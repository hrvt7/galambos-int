// Same as hostile-test, but with the AI mapping suggester for unknown headers (needs ANTHROPIC_API_KEY).
import Anthropic from '@anthropic-ai/sdk';
import { AS_OF } from '../../lib/gi/generator';
import { hardDataset } from '../../lib/gi/hard';
import { hostileExports } from '../../lib/gi/hostile';
import { importFiles } from '../../lib/gi/service';
import { aiSuggester, aiValueSuggester } from '../../lib/gi/import/ai-suggest';
import { runRules } from '../../lib/gi/rules';
import { report } from './hard-test';

const hd = hardDataset();
const variant = (process.argv[2] === 'v2' ? 'v2' : 'v1') as 'v1' | 'v2';
const ai = new Anthropic();
const imp = await importFiles(await hostileExports(hd.tables, variant), aiSuggester(ai), undefined, aiValueSuggester(ai));
for (const r of imp.reports) {
  console.log(`${r.file} → ${r.entityLabel}: ${r.stats.ok}/${r.stats.rows} betöltve, ${r.stats.errors} hibás, hiányzó: ${r.missingRequired.join(',') || '–'}`);
  console.log('   ', r.mapping.map((m) => `${m.header}→${m.field ?? '∅'}${m.source === 'ai' ? '(AI)' : ''}${m.aiValues ? `[AI-értékek: ${Object.keys(m.aiValues).length}]` : ''}`).join(' | '));
  if (r.errors.length) console.log('    pl.', r.errors[0].message);
}
const TX = ['transport_orders', 'shipment_events', 'documents', 'invoices', 'invoice_lines'];
const rep = report(runRules({ ...hd.tables, ...Object.fromEntries(TX.map((k) => [k, imp.tables[k] ?? []])) }, { asOf: AS_OF }).anomalies, hd);
const an = rep.rows.filter((r) => r.kind === 'anomaly'), tr = rep.rows.filter((r) => r.kind === 'trap');
console.log(`\nB+AI: alap ${rep.baseRecall}/148 · új ${an.filter((r) => r.ok).length}/${an.length} · csapda ${tr.filter((r) => r.ok).length}/${tr.length} · téves riasztás ${rep.fps.length}`);
