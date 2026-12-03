-- Supabase only: row level security for schema gi. A signed-in user sees only the rows of organizations
-- they are a member of. The server uses the service role (bypasses RLS) and always filters by org_id itself.
do $$
declare t text;
begin
  foreach t in array array['organizations','memberships','audit_log','data_sources','imports','column_mappings','customers','subcontractors',
    'suppliers','locations','vehicles','tariffs','transport_orders','shipment_events','cost_items','invoices','documents',
    'warehouse_movements','analysis_runs','anomalies','assistant_sessions','ground_truth']
  loop
    execute format('alter table gi.%I enable row level security', t);
  end loop;
  foreach t in array array['audit_log','data_sources','imports','column_mappings','customers','subcontractors','suppliers','locations',
    'vehicles','tariffs','transport_orders','shipment_events','cost_items','invoices','documents','warehouse_movements',
    'analysis_runs','anomalies','assistant_sessions','ground_truth']
  loop
    execute format('create policy %I on gi.%I for select to authenticated using (org_id in (select org_id from gi.memberships where user_id = auth.uid()))', t || '_member_read', t);
  end loop;
end $$;

alter table gi.staging_rows enable row level security;
alter table gi.invoice_lines enable row level security;
alter table gi.anomaly_evidence enable row level security;
alter table gi.assistant_tool_calls enable row level security;
alter table gi.fx_rates enable row level security;
create policy fx_read on gi.fx_rates for select to authenticated using (true);
create policy memberships_self on gi.memberships for select to authenticated using (user_id = auth.uid());
create policy organizations_member on gi.organizations for select to authenticated using (id in (select org_id from gi.memberships where user_id = auth.uid()));
create policy invoice_lines_member on gi.invoice_lines for select to authenticated using (invoice_id in (select id from gi.invoices));
create policy evidence_member on gi.anomaly_evidence for select to authenticated using (anomaly_id in (select id from gi.anomalies));
alter view gi.v_order_waiting set (security_invoker = true);

grant usage on schema gi to authenticated, service_role;
grant select on all tables in schema gi to authenticated;
grant all on all tables in schema gi to service_role;
grant all on all sequences in schema gi to service_role;
