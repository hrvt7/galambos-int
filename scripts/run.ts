// End-to-end run without database or AI: generate → write exports → reconcile → measure.
import { mkdirSync, writeFileSync } from 'node:fs';
import { ALIASES, CUSTOMERS } from '../lib/masterdata';
import { reconcile, totals } from '../lib/reconcile/engine';
import { evaluate } from '../lib/eval';
import { generate } from './generate';

const t0 = performance.now();
const ds = generate();
const customer = CUSTOMERS[0];

mkdirSync('data', { recursive: true });
writeFileSync(
  'data/waprom_export.csv',
  ['id;datum;mozgasnem;ugyfel;cikkszam;db;bizonylat', ...ds.movements.map((m) => [m.id, m.date, m.kind, m.customerId, m.typeCode, m.qty, m.docNo ?? ''].join(';'))].join('\n'),
);
writeFileSync(
  'data/mososor.csv',
  ['id;datum;gep;cikkszam;mosott_db;selejt_db', ...ds.washRuns.map((w) => [w.id, w.date, w.machine, w.typeCode, w.washedQty, w.rejectedQty].join(';'))].join('\n'),
);
writeFileSync('data/ugyfel_kimutatas.json', JSON.stringify(ds.statement, null, 2));
writeFileSync('data/injected_errors.json', JSON.stringify(ds.injected, null, 2));

const result = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
const ms = Math.round(performance.now() - t0);
writeFileSync('data/result.json', JSON.stringify(result, null, 2));

const t = totals(result);
const ev = evaluate(result.findings, ds.injected);

console.log(`\n${customer.name} · ${result.periodFrom} – ${result.periodTo}`);
console.log(`Mozgások: ${ds.movements.length} · mosási futások: ${ds.washRuns.length} · kimutatássorok: ${ds.statement.details.length}\n`);
console.table(result.balances.map((b) => ({ típus: b.typeCode, nálunk: b.ourClosing, ügyfélnél: b.customerClosing, eltérés: b.diff, megmagyarázva: b.explained, maradék: b.residual, 'eltérés €': b.diffEur })));
console.table(result.findings.map((f) => ({ osztály: f.class, típus: f.typeCode, db: f.qty, '€': f.amountEur, bizonylat: f.docNo ?? '' })));
console.log(`Bruttó eltérés: ${t.grossEur} € · szabállyal magyarázva: ${t.explainedEur} € · agentre vár: ${t.unexplainedEur} €`);
console.log(`Precision: ${(ev.precision * 100).toFixed(1)} % · Recall: ${(ev.recall * 100).toFixed(1)} % · ${ev.truePositives}/${ds.injected.length} hiba · ${ms} ms`);
if (ev.missed.length) console.log('Kimaradt:', ev.missed);
if (ev.falsePositives.length) console.log('Téves riasztás:', ev.falsePositives);
if (result.unresolvedCodes.length) console.log('Feloldatlan kódok:', result.unresolvedCodes);
if (result.arithmeticErrors.length) console.log('Aritmetikai hiba:', result.arithmeticErrors);
