import { describe, expect, it } from 'vitest';
import { ALIASES, CUSTOMERS } from '../../masterdata';
import type { Movement, Statement } from '../../types';
import { reconcile } from '../engine';
import { evaluate } from '../../eval';
import { generate } from '../../../scripts/generate';

const customer = CUSTOMERS[0];
const P = { from: '2026-11-01', to: '2026-11-30' };
const opening = { KLT4315: 100, KLT6420: 100 };

// Small hand-written fixture: two documents, two types.
const mv = (id: string, date: string, kind: Movement['kind'], typeCode: string, qty: number, docNo?: string): Movement => ({
  id,
  customerId: customer.id,
  date,
  kind,
  typeCode,
  qty,
  docNo,
});
const base: Movement[] = [
  mv('M1', '2026-11-10', 'receipt', 'KLT4315', 50, 'IN-1'),
  mv('M2', '2026-11-10', 'receipt', 'KLT6420', 30, 'IN-1'),
  mv('M3', '2026-11-12', 'dispatch', 'KLT4315', 40, 'OUT-1'),
  mv('M4', '2026-11-12', 'dispatch', 'KLT6420', 20, 'OUT-1'),
];
const code = { KLT4315: '4315-KLT', KLT6420: '6280 KLT kék' } as const;

function statementFrom(details: Statement['details']): Statement {
  const summary = (['KLT4315', 'KLT6420'] as const).map((t) => {
    const rows = details.filter((d) => d.customerCode === code[t]);
    const s = (dir: string) => rows.filter((r) => r.direction === dir).reduce((a, r) => a + r.qty, 0);
    const o = opening[t];
    return { customerCode: code[t], opening: o, received: s('receipt'), returned: s('dispatch'), scrapped: s('scrap'), closing: o + s('receipt') - s('dispatch') - s('scrap') };
  });
  return { customerId: customer.id, periodFrom: P.from, periodTo: P.to, summary, details };
}
const cleanDetails = (): Statement['details'] =>
  base.map((m) => ({ docNo: m.docNo!, date: m.date, direction: m.kind === 'receipt' ? 'receipt' : 'dispatch', customerCode: code[m.typeCode as keyof typeof code], qty: m.qty }));

const run = (details: Statement['details'], movements = base) =>
  reconcile({ customer, opening, movements, statement: statementFrom(details), aliases: ALIASES });

describe('reconcile – rules', () => {
  it('matching books produce no findings', () => {
    const r = run(cleanDetails());
    expect(r.findings).toEqual([]);
    expect(r.balances.every((b) => b.diff === 0)).toBe(true);
  });

  it('missing dispatch line → missing_delivery_note, customer higher', () => {
    const r = run(cleanDetails().filter((d) => !(d.docNo === 'OUT-1' && d.customerCode === code.KLT6420)));
    expect(r.findings).toMatchObject([{ class: 'missing_delivery_note', typeCode: 'KLT6420', qty: 20, docNo: 'OUT-1' }]);
  });

  it('receipt in the last 2 days missing → cutoff_timing', () => {
    const movements = [...base, mv('M5', '2026-11-30', 'receipt', 'KLT4315', 25, 'IN-2')];
    const r = run(cleanDetails(), movements);
    expect(r.findings).toMatchObject([{ class: 'cutoff_timing', typeCode: 'KLT4315', qty: -25 }]);
  });

  it('same line twice → duplicate_line', () => {
    const d = cleanDetails();
    const r = run([...d, { ...d[0] }]);
    expect(r.findings).toMatchObject([{ class: 'duplicate_line', typeCode: 'KLT4315', qty: 50 }]);
  });

  it('line booked under another type of the same family → type_code_mismatch on both types, not a duplicate', () => {
    const d = cleanDetails();
    d[3] = { ...d[3], customerCode: code.KLT4315, qty: 20 }; // KLT6420 dispatch booked as KLT4315
    const r = run(d);
    expect(r.findings.map((f) => [f.class, f.typeCode, f.qty])).toEqual([
      ['type_code_mismatch', 'KLT6420', 20],
      ['type_code_mismatch', 'KLT4315', -20],
    ]);
  });

  it('different quantity on the same line → qty_mismatch', () => {
    const d = cleanDetails();
    d[0] = { ...d[0], qty: 48 };
    const r = run(d);
    expect(r.findings).toMatchObject([{ class: 'qty_mismatch', typeCode: 'KLT4315', qty: -2 }]);
  });

  it('scrap report not booked by the customer → scrap_unbooked', () => {
    const movements = [...base, mv('M6', '2026-11-11', 'wash_reject', 'KLT4315', 3), mv('M7', '2026-11-13', 'scrap_report', 'KLT4315', 3, 'SJK-1')];
    const r = run(cleanDetails(), movements);
    expect(r.findings).toMatchObject([{ class: 'scrap_unbooked', typeCode: 'KLT4315', qty: 3, docNo: 'SJK-1' }]);
  });

  it('stocktake loss nobody explains → unexplained, above tolerance only', () => {
    const big = run(cleanDetails(), [...base, mv('M8', '2026-11-18', 'correction', 'KLT6420', -9)]);
    expect(big.findings).toMatchObject([{ class: 'unexplained', typeCode: 'KLT6420', qty: 9 }]);
    const small = run(cleanDetails(), [...base, mv('M9', '2026-11-18', 'correction', 'KLT6420', -1)]);
    expect(small.findings).toEqual([]); // within the 2-piece tolerance
  });

  it('unknown customer code is reported for alias proposal, not silently matched', () => {
    const d = cleanDetails();
    d[0] = { ...d[0], customerCode: '4315 KLT ZÖLD' };
    const r = run(d);
    expect(r.unresolvedCodes).toContain('4315 KLT ZÖLD');
  });

  it('money is exact to the cent', () => {
    const r = run(cleanDetails().filter((x) => !(x.docNo === 'OUT-1' && x.customerCode === code.KLT6420)));
    expect(r.findings[0].amountEur).toBe('178.00'); // 20 × 8.90
  });
});

describe('reconcile – generated data', () => {
  it.each(['2026', '7', '42', 'galambos', 'vep'])('finds every injected error, no false alarms (seed %s)', (seed) => {
    const ds = generate({ seed });
    const r = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
    const ev = evaluate(r.findings, ds.injected);
    expect(ev.missed).toEqual([]);
    expect(ev.falsePositives).toEqual([]);
    expect(r.arithmeticErrors).toEqual([]);
  });

  it('explained + residual always equals the full difference', () => {
    const ds = generate({ seed: 'invariant' });
    const r = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
    for (const b of r.balances) expect(b.explained + b.residual).toBe(b.diff);
  });

  it('without injected errors only the natural wash-reject difference remains', () => {
    const ds = generate({ seed: 'clean', injectErrors: false });
    const r = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
    expect(r.findings.every((f) => f.class === 'wash_reject_pending')).toBe(true);
  });
});
