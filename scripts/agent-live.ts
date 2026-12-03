// Live run: reconcile → let the agent investigate every unexplained difference with the real Claude API.
import Anthropic from '@anthropic-ai/sdk';
import { ALIASES, CUSTOMERS } from '../lib/masterdata';
import { reconcile } from '../lib/reconcile/engine';
import { DEFAULT_MODEL } from '../lib/ai/extract';
import { investigate } from '../lib/agent/investigate';
import { generate } from './generate';

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('Hiányzik az ANTHROPIC_API_KEY (.env.local).');
  process.exit(1);
}
const ds = generate();
const r = reconcile({ customer: CUSTOMERS[0], opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
const open = r.findings.filter((f) => f.class === 'unexplained');
console.log(`Modell: ${DEFAULT_MODEL} · megmagyarázatlan tételek: ${open.length}\n`);

for (const f of open) {
  console.log(`▶ ${f.typeCode} ${f.qty > 0 ? '+' : ''}${f.qty} db (${f.amountEur} €)`);
  const t0 = performance.now();
  const inv = await investigate({
    client: new Anthropic(),
    ds: { customerId: ds.customerId, opening: ds.opening, movements: ds.movements, washRuns: ds.washRuns, statement: ds.statement },
    finding: f,
    periodFrom: r.periodFrom,
    periodTo: r.periodTo,
    onStep: (s) => console.log(`  ${s.seq}. ${s.tool} ${JSON.stringify(s.input).slice(0, 110)} → ${s.outputSummary}`),
  });
  const c = inv.conclusion;
  console.log(`\n  Gyökérok: ${c?.rootCause ?? '—'} (bizonyosság ${c?.confidence ?? 0}) · ${inv.stoppedBecause}`);
  console.log(`  Magyarázat: ${c?.explanation ?? '—'}`);
  console.log(`  Bizonyíték: ${c?.evidenceIds.join(', ') || '—'}${inv.rejectedEvidence.length ? ` · elutasítva: ${inv.rejectedEvidence.join(', ')}` : ''}`);
  console.log(`  Javasolt lépés: ${c?.suggestedAction ?? '—'}`);
  const truth = ds.injected.find((e) => e.class === 'real_loss' && e.typeCode === f.typeCode);
  const correct = truth && c?.rootCause === 'stocktake_correction' && c.evidenceIds.some((id) => ds.movements.find((m) => m.id === id || m.docNo === id)?.kind === 'correction');
  console.log(`  Ground truth: ${correct ? 'HELYES gyökérok, valós bizonyítékkal' : 'nem egyezik'}`);
  console.log(`  ${inv.usage.calls} hívás · ${inv.usage.inputTokens}+${inv.usage.outputTokens} token · ${Math.round(performance.now() - t0)} ms\n`);
}
