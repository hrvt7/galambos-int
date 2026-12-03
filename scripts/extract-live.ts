// Live run with the real Claude API: render the customer XLSX → extract → reconcile → measure.
// Needs ANTHROPIC_API_KEY in .env.local (never commit it). Run: npm run extract:live
import Anthropic from '@anthropic-ai/sdk';
import { writeFileSync, mkdirSync } from 'node:fs';
import { ALIASES, CUSTOMERS } from '../lib/masterdata';
import { extractStatement, DEFAULT_MODEL } from '../lib/ai/extract';
import { reconcile, totals } from '../lib/reconcile/engine';
import { evaluate } from '../lib/eval';
import { generate } from './generate';
import { renderStatementXlsx, xlsxToText } from './render/xlsx';

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('Hiányzik az ANTHROPIC_API_KEY (.env.local).');
  process.exit(1);
}
const customer = CUSTOMERS[0];
const ds = generate();
const xlsx = await renderStatementXlsx(ds.statement, customer.name);
mkdirSync('data', { recursive: true });
writeFileSync('data/ugyfel_kimutatas_2026-11.xlsx', xlsx);

const t0 = performance.now();
const ex = await extractStatement({ client: new Anthropic(), customerId: customer.id, input: { kind: 'text', text: await xlsxToText(xlsx) } });
const r = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: ex.statement, aliases: ALIASES });
const ev = evaluate(r.findings, ds.injected);
const t = totals(r);
console.log(`Modell: ${DEFAULT_MODEL} · kinyerés: ${ex.status} · ${ex.usage.calls} hívás · ${ex.usage.inputTokens}+${ex.usage.outputTokens} token`);
if (ex.issues.length) console.log('Ellenőrzési problémák:', ex.issues);
console.log(`Bruttó: ${t.grossEur} € · magyarázva: ${t.explainedEur} € · agentre vár: ${t.unexplainedEur} €`);
console.log(`Precision ${(ev.precision * 100).toFixed(1)} % · Recall ${(ev.recall * 100).toFixed(1)} % · ${Math.round(performance.now() - t0)} ms`);
