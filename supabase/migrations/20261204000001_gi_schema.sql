-- GALAMBOS INTELLIGENCE – unified schema "gi".
-- Every business row carries org_id (tenant isolation) and, when it came from a file, import_id (data lineage).
-- Money: numeric(14,2) in the document's own currency; EUR values are derived through fx_rates.

create schema if not exists gi;
set search_path to gi;

-- ---------- Platform ----------
create table organizations (id text primary key, name text not null, base_currency text not null default 'EUR');
create table memberships (
  user_id uuid not null,
  org_id text not null references organizations(id),
  role text not null check (role in ('admin','analyst','viewer')),
  primary key (user_id, org_id)
);
create table audit_log (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  actor text not null,
  action text not null,
  entity text,
  entity_id text,
  details jsonb not null default '{}',
  at timestamptz not null default now()
);

-- ---------- Import ----------
create table data_sources (
  id text primary key,
  org_id text not null references organizations(id),
  system text not null,                      -- innoTMS, WaProM, GLABs, manual, generator …
  adapter text not null,                     -- generic-csv, generic-xlsx, json, pdf-invoice …
  description text
);
create table imports (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  source_id text references data_sources(id),
  target_entity text,
  file_name text not null,
  file_sha256 text not null,
  file_type text not null,
  status text not null default 'uploaded' check (status in ('uploaded','profiled','mapped','committed','failed','reverted')),
  row_count integer not null default 0,
  ok_count integer not null default 0,
  error_count integer not null default 0,
  duplicate_count integer not null default 0,
  errors jsonb not null default '[]',
  created_by text,
  created_at timestamptz not null default now(),
  unique (org_id, file_sha256)
);
create table column_mappings (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  source_id text references data_sources(id),
  header_fingerprint text not null,
  target_entity text not null,
  mapping jsonb not null,
  created_at timestamptz not null default now(),
  unique (org_id, header_fingerprint, target_entity)
);
create table staging_rows (
  id bigint generated always as identity primary key,
  import_id bigint not null references imports(id) on delete cascade,
  row_no integer not null,
  raw jsonb not null,
  errors jsonb not null default '[]',
  target_id text
);

-- ---------- Master data ----------
create table customers (
  id text primary key, org_id text not null references organizations(id),
  name text not null, country text not null, currency text not null check (currency in ('EUR','HUF')),
  industry text not null, vat_no text, import_id bigint references imports(id) on delete set null
);
create table subcontractors (
  id text primary key, org_id text not null references organizations(id),
  name text not null, country text not null, currency text not null check (currency in ('EUR','HUF')),
  vat_no text, import_id bigint references imports(id) on delete set null
);
create table suppliers (
  id text primary key, org_id text not null references organizations(id),
  name text not null, category text not null
);
create table locations (
  id text primary key, org_id text not null references organizations(id),
  name text not null, kind text not null check (kind in ('warehouse','customer_site')),
  city text not null, country text not null, lat numeric(8,5) not null, lon numeric(8,5) not null,
  customer_id text references customers(id)
);
create table vehicles (
  id text primary key, org_id text not null references organizations(id),
  plate text not null, type text not null, fuel_l_per_100km numeric(5,1) not null,
  home_location_id text references locations(id)
);
create table tariffs (
  id text primary key, org_id text not null references organizations(id),
  party_type text not null check (party_type in ('customer','subcontractor')),
  party_id text not null,
  currency text not null,
  free_wait_min integer not null default 120,
  wait_rate_per_hour numeric(10,2) not null default 0,
  billing_increment_min integer not null default 30,
  fuel_surcharge_pct numeric(5,2) not null default 0,
  allowed_surcharges text[] not null default '{}',
  surcharge_cap_pct numeric(5,2) not null default 0,
  amount_tolerance_pct numeric(5,2) not null default 1,
  amount_tolerance_abs numeric(10,2) not null default 5,
  pod_due_days integer not null default 7,
  invoice_due_days integer not null default 10,
  unique (party_type, party_id)
);
create table fx_rates (day date primary key, huf_per_eur numeric(10,4) not null);

-- ---------- Transport ----------
create table transport_orders (
  id text primary key, org_id text not null references organizations(id),
  customer_id text not null references customers(id),
  subcontractor_id text references subcontractors(id),
  vehicle_id text references vehicles(id),
  origin_id text not null references locations(id),
  destination_id text not null references locations(id),
  planned_pickup date not null,
  distance_km integer not null check (distance_km > 0),
  customer_price numeric(14,2) not null, customer_currency text not null,
  subcontractor_cost numeric(14,2), subcontractor_currency text,
  status text not null default 'delivered' check (status in ('planned','in_transit','delivered','cancelled')),
  import_id bigint references imports(id) on delete set null,
  check ((subcontractor_id is null) <> (vehicle_id is null))
);
create index on transport_orders (org_id, planned_pickup);
create index on transport_orders (customer_id);
create index on transport_orders (subcontractor_id);

create table shipment_events (
  id text primary key, org_id text not null references organizations(id),
  order_id text not null references transport_orders(id) on delete cascade,
  location_id text not null references locations(id),
  kind text not null check (kind in ('arrival_pickup','loading_start','loading_end','departure_pickup','arrival_delivery','unloading_start','unloading_end','delivered')),
  ts timestamptz not null,
  import_id bigint references imports(id) on delete set null
);
create index on shipment_events (order_id);
create index on shipment_events (location_id, kind);

create table cost_items (
  id text primary key, org_id text not null references organizations(id),
  order_id text references transport_orders(id) on delete cascade,
  vehicle_id text references vehicles(id),
  day date not null,
  category text not null check (category in ('fuel','toll','driver','maintenance')),
  amount numeric(14,2) not null, currency text not null,
  liters numeric(10,1),
  import_id bigint references imports(id) on delete set null
);
create index on cost_items (order_id);
create index on cost_items (day, category);

-- ---------- Documents ----------
create table invoices (
  id text primary key, org_id text not null references organizations(id),
  direction text not null check (direction in ('outbound','inbound')),
  counterparty_type text not null check (counterparty_type in ('customer','subcontractor','supplier')),
  counterparty_id text not null,
  invoice_no text not null,
  issue_date date not null,
  service_date date not null,
  currency text not null,
  net_total numeric(14,2) not null,
  source text not null default 'csv',
  extraction_confidence numeric(4,3) not null default 1,
  import_id bigint references imports(id) on delete set null
);
create index on invoices (org_id, counterparty_id, invoice_no);
create table invoice_lines (
  id text primary key,
  invoice_id text not null references invoices(id) on delete cascade,
  line_no integer not null,
  order_id text references transport_orders(id),
  kind text not null check (kind in ('freight','waiting','fuel_surcharge','other_surcharge','fuel','toll','maintenance')),
  description text not null,
  quantity numeric(12,2) not null default 1,
  unit_price numeric(14,2) not null,
  amount numeric(14,2) not null
);
create index on invoice_lines (order_id);
create index on invoice_lines (invoice_id);

create table documents (
  id text primary key, org_id text not null references organizations(id),
  order_id text not null references transport_orders(id) on delete cascade,
  kind text not null check (kind in ('CMR','POD')),
  doc_no text not null,
  delivery_date date,
  received_at date not null,
  signed boolean not null default true,
  remarks text,
  confidence numeric(4,3) not null default 1,
  import_id bigint references imports(id) on delete set null
);
create index on documents (order_id, kind);

-- ---------- Warehouse (Module B) ----------
create table warehouse_movements (
  id text primary key, org_id text not null references organizations(id),
  location_id text not null references locations(id),
  customer_id text references customers(id),
  ts timestamptz not null,
  kind text not null check (kind in ('inbound','outbound','relocation','packaging_out','packaging_return')),
  item text not null,
  qty integer not null,
  pallets integer not null default 0,
  ref_movement_id text references warehouse_movements(id),
  expected_return date,
  import_id bigint references imports(id) on delete set null
);
create index on warehouse_movements (location_id, ts);

-- ---------- Analysis ----------
create table analysis_runs (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  period_from date not null, period_to date not null,
  rule_version text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz, duration_ms integer,
  counts jsonb not null default '{}'
);
create table anomalies (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  run_id bigint not null references analysis_runs(id) on delete cascade,
  type text not null,
  severity text not null check (severity in ('high','medium','low')),
  status text not null default 'open' check (status in ('open','investigating','resolved','dismissed')),
  title text not null,
  expected_value numeric(14,2), actual_value numeric(14,2), difference numeric(14,2),
  currency text,
  exposure_eur numeric(14,2) not null default 0,
  confidence numeric(4,3) not null default 1,
  priority numeric(14,2) not null default 0,
  explanation text not null,
  ai_explanation text,
  recommended_action text not null,
  order_id text references transport_orders(id),
  counterparty_id text,
  created_at timestamptz not null default now()
);
create index on anomalies (org_id, run_id, priority desc);
create table anomaly_evidence (
  id bigint generated always as identity primary key,
  anomaly_id bigint not null references anomalies(id) on delete cascade,
  source_table text not null, source_id text not null, field text, note text
);
create table assistant_sessions (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  created_by text, created_at timestamptz not null default now()
);
create table assistant_tool_calls (
  id bigint generated always as identity primary key,
  session_id bigint not null references assistant_sessions(id) on delete cascade,
  question text, tool text not null, input jsonb not null, output_summary text,
  referenced jsonb not null default '[]', at timestamptz not null default now()
);

-- Ground truth for the synthetic dataset only (used by the measurement panel).
create table ground_truth (
  id bigint generated always as identity primary key,
  org_id text not null references organizations(id),
  type text not null, ref_table text not null, ref_id text not null,
  expected text, actual text, note text
);

-- ---------- Helper views ----------
create view v_order_waiting as
select o.id as order_id, o.org_id,
  greatest(0, extract(epoch from (ls.ts - ap.ts)) / 60)::integer as pickup_wait_min,
  greatest(0, extract(epoch from (us.ts - ad.ts)) / 60)::integer as delivery_wait_min,
  dl.ts as delivered_at
from transport_orders o
left join shipment_events ap on ap.order_id = o.id and ap.kind = 'arrival_pickup'
left join shipment_events ls on ls.order_id = o.id and ls.kind = 'loading_start'
left join shipment_events ad on ad.order_id = o.id and ad.kind = 'arrival_delivery'
left join shipment_events us on us.order_id = o.id and us.kind = 'unloading_start'
left join shipment_events dl on dl.order_id = o.id and dl.kind = 'delivered';
