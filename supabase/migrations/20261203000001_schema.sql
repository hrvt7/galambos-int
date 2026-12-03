-- GöngyölegKontroll – schema. Quantities are integers, money is numeric(12,2).

create table packaging_types (
  code text primary key,
  name text not null,
  family text not null check (family in ('KLT','GLT','GBOX')),
  unit_value_eur numeric(10,2) not null -- estimate
);

create table customers (
  id text primary key,
  name text not null,
  industry text not null,
  tolerance_pct numeric(5,2) not null default 0.5,
  tolerance_min_qty integer not null default 2
);

create table type_aliases (
  id bigint generated always as identity primary key,
  customer_id text not null references customers(id),
  alias_code text not null,
  type_code text not null references packaging_types(code),
  status text not null check (status in ('proposed','approved','rejected')),
  proposed_by text not null default 'human' check (proposed_by in ('ai','human')),
  reason text,
  created_at timestamptz not null default now(),
  unique (customer_id, alias_code)
);

create table opening_balances (
  customer_id text not null references customers(id),
  type_code text not null references packaging_types(code),
  qty integer not null,
  primary key (customer_id, type_code)
);

-- Simulated QLM-WaProM export.
create table movements (
  id text primary key,
  customer_id text not null references customers(id),
  date date not null,
  kind text not null check (kind in ('receipt','dispatch','wash_reject','scrap_report','correction')),
  type_code text not null references packaging_types(code),
  qty integer not null,
  doc_no text
);
create index movements_customer_date on movements (customer_id, date);
create index movements_doc on movements (doc_no);

create table wash_runs (
  id text primary key,
  customer_id text not null references customers(id),
  date date not null,
  machine text not null,
  type_code text not null references packaging_types(code),
  washed_qty integer not null,
  rejected_qty integer not null
);

create table customer_statements (
  id bigint generated always as identity primary key,
  customer_id text not null references customers(id),
  period_from date not null,
  period_to date not null,
  file_path text,
  file_type text check (file_type in ('xlsx','pdf','scan','json')),
  extracted_json jsonb,
  extraction_status text not null default 'pending' check (extraction_status in ('pending','extracted','needs_review','failed')),
  created_at timestamptz not null default now()
);

create table statement_lines (
  id bigint generated always as identity primary key,
  statement_id bigint not null references customer_statements(id) on delete cascade,
  customer_code text not null,
  type_code text references packaging_types(code), -- null until resolved
  opening integer not null,
  received integer not null,
  returned integer not null,
  scrapped integer not null,
  closing integer not null,
  arithmetic_ok boolean generated always as (opening + received - returned - scrapped = closing) stored
);

create table statement_details (
  id bigint generated always as identity primary key,
  statement_id bigint not null references customer_statements(id) on delete cascade,
  doc_no text not null,
  date date not null,
  direction text not null check (direction in ('receipt','dispatch','scrap')),
  customer_code text not null,
  qty integer not null
);

create table reconciliation_runs (
  id bigint generated always as identity primary key,
  statement_id bigint not null references customer_statements(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  tokens_in integer default 0,
  tokens_out integer default 0,
  cost_usd numeric(10,4) default 0,
  result jsonb
);

create table discrepancies (
  id bigint generated always as identity primary key,
  run_id bigint not null references reconciliation_runs(id) on delete cascade,
  class text not null,
  type_code text not null references packaging_types(code),
  counterpart_type_code text references packaging_types(code),
  qty integer not null,
  amount_eur numeric(12,2) not null,
  doc_no text,
  evidence jsonb not null default '[]',
  rule_note text not null,
  ai_explanation text,
  status text not null default 'open' check (status in ('open','explained','disputed','accepted'))
);

create table agent_steps (
  id bigint generated always as identity primary key,
  run_id bigint not null references reconciliation_runs(id) on delete cascade,
  seq integer not null,
  tool_name text not null,
  input jsonb not null,
  output_summary text,
  ts timestamptz not null default now()
);

-- Ground truth for the precision/recall panel. Demo only.
create table injected_errors (
  id bigint generated always as identity primary key,
  customer_id text not null references customers(id),
  period_to date not null,
  class text not null,
  type_code text not null references packaging_types(code),
  qty integer not null,
  doc_no text
);

-- ---------- Ledger: the SQL twin of lib/reconcile/ledger.ts ----------

create view v_movement_effect as
select m.*,
  case m.kind
    when 'receipt' then m.qty
    when 'dispatch' then -m.qty
    when 'wash_reject' then -m.qty
    when 'scrap_report' then 0
    when 'correction' then m.qty
  end as effect
from movements m;

create view v_ledger_daily as
with daily as (
  select customer_id, type_code, date, sum(effect)::integer as net
  from v_movement_effect group by 1, 2, 3
)
select d.customer_id, d.type_code, d.date, d.net,
  (coalesce(o.qty, 0) + sum(d.net) over (partition by d.customer_id, d.type_code order by d.date))::integer as closing
from daily d
left join opening_balances o using (customer_id, type_code);

create function ledger_at(p_customer text, p_until date)
returns table (type_code text, balance integer)
language sql stable as $$
  select o.type_code,
    (o.qty + coalesce((select sum(e.effect) from v_movement_effect e
       where e.customer_id = p_customer and e.type_code = o.type_code and e.date <= p_until), 0))::integer
  from opening_balances o
  where o.customer_id = p_customer
$$;

create function pending_wash_rejects(p_customer text, p_until date)
returns table (type_code text, qty integer)
language sql stable as $$
  select m.type_code,
    sum(case m.kind when 'wash_reject' then m.qty when 'scrap_report' then -m.qty else 0 end)::integer
  from movements m
  where m.customer_id = p_customer and m.date <= p_until and m.kind in ('wash_reject','scrap_report')
  group by m.type_code
$$;

create view v_run_metrics as
select r.id as run_id,
  count(d.id) filter (where d.class <> 'wash_reject_pending') as findings,
  sum(abs(d.amount_eur)) as gross_eur,
  sum(abs(d.amount_eur)) filter (where d.class <> 'unexplained') as explained_eur,
  sum(abs(d.amount_eur)) filter (where d.class = 'unexplained') as unexplained_eur,
  r.duration_ms, r.tokens_in, r.tokens_out, r.cost_usd
from reconciliation_runs r left join discrepancies d on d.run_id = r.id
group by r.id;
