-- Supabase only (needs the auth schema). The demo runs with one signed-in role.
do $$
declare t text;
begin
  foreach t in array array['packaging_types','customers','type_aliases','opening_balances','movements','wash_runs',
    'customer_statements','statement_lines','statement_details','reconciliation_runs','discrepancies','agent_steps','injected_errors']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for all to authenticated using (true) with check (true)', t || '_authenticated', t);
  end loop;
end $$;

alter view v_movement_effect set (security_invoker = true);
alter view v_ledger_daily set (security_invoker = true);
alter view v_run_metrics set (security_invoker = true);
