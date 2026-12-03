// Loads the synthetic dataset into Supabase (schema gi) over HTTPS with the service role key.
// Idempotent: removes the demo organization's rows first. Needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
// and "gi" listed under Supabase → Project Settings → Data API → Exposed schemas.
import { createClient } from '@supabase/supabase-js';
import { generateGi, ORG_ID } from '../../lib/gi/generator';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Hiányzik a SUPABASE_URL vagy a SUPABASE_SERVICE_ROLE_KEY (.env.local).');
  process.exit(1);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = createClient<any, 'gi', 'gi'>(url, key, { db: { schema: 'gi' }, auth: { persistSession: false } });
const ds = generateGi();

const must = (label: string, res: { error: { message: string } | null }) => {
  if (res.error) {
    console.error(`✗ ${label}: ${res.error.message}`);
    if (/schema must be one of|Invalid schema/i.test(res.error.message)) console.error('  → Add "gi" to Supabase → Project Settings → Data API → Exposed schemas.');
    process.exit(1);
  }
};

const t0 = Date.now();
console.log('Régi demóadat törlése…');
// children first; invoice_lines and events cascade from their parents
for (const t of ['ground_truth', 'anomalies', 'analysis_runs', 'warehouse_movements', 'documents', 'invoices', 'cost_items', 'shipment_events', 'transport_orders', 'tariffs', 'vehicles', 'locations', 'suppliers', 'subcontractors', 'customers', 'data_sources']) {
  must(`delete ${t}`, await db.from(t).delete().eq('org_id', ORG_ID));
}
must('upsert organization', await db.from('organizations').upsert(ds.tables.organizations));

for (const [table, rows] of Object.entries(ds.tables)) {
  if (table === 'organizations') continue;
  const chunk = 1000;
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    must(`${table} ${i}`, table === 'fx_rates' ? await db.from(table).upsert(slice) : await db.from(table).insert(slice));
  }
  console.log(`✓ ${table.padEnd(22)} ${rows.length}`);
}
must('ground_truth', await db.from('ground_truth').insert(ds.groundTruth.map((g) => ({ org_id: ORG_ID, ...g }))));
console.log(`✓ ground_truth            ${ds.groundTruth.length}`);
console.log(`Kész, ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
