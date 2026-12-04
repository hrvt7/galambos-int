// B – hostile formats: same hard data, unseen export shapes. Prints what the importer understood and the result.
import { mkdirSync, writeFileSync } from 'node:fs';
import { AS_OF } from '../../lib/gi/generator';
import { hardDataset } from '../../lib/gi/hard';
import { hostileExports } from '../../lib/gi/hostile';
import { importFiles } from '../../lib/gi/service';
import { runRules } from '../../lib/gi/rules';
import { report } from './hard-test';

const hd = hardDataset();
const variant = (process.argv[2] === 'v2' ? 'v2' : 'v1') as 'v1' | 'v2';
const files = await hostileExports(hd.tables, variant);
mkdirSync('data/gi-hard', { recursive: true });
for (const f of files) writeFileSync(`data/gi-hard/${f.name}`, f.data);
const imp = await importFiles(files);
for (const r of imp.reports) {
  console.log(`${r.file} → ${r.entityLabel}: ${r.stats.ok}/${r.stats.rows} betöltve, ${r.stats.errors} hibás, hiányzó kötelező: ${r.missingRequired.join(',') || '–'}`);
  console.log('   ', r.mapping.map((m) => `${m.header}→${m.field ?? '∅'}`).join(' | '));
  if (r.errors.length) console.log('    pl.', r.errors[0].message);
}
// honest: a file that did not import means that data is missing, not that the original is used instead
const TX = ['transport_orders', 'shipment_events', 'documents', 'invoices', 'invoice_lines'];
const tables = { ...hd.tables, ...Object.fromEntries(TX.map((k) => [k, imp.tables[k] ?? []])) };
const rep = report(runRules(tables, { asOf: AS_OF }).anomalies, hd);
const an = rep.rows.filter((r) => r.kind === 'anomaly'), tr = rep.rows.filter((r) => r.kind === 'trap');
console.log(`\nB eredmény: alap ${rep.baseRecall}/148 · új ${an.filter((r) => r.ok).length}/${an.length} · csapda ${tr.filter((r) => r.ok).length}/${tr.length} · téves riasztás ${rep.fps.length}`);
