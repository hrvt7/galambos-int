// Phase 0 guard rails from the production readiness audit: nothing may be skipped or converted silently,
// and an own double-issued invoice is a liability, not recoverable money.
import { describe, expect, it } from 'vitest';
import { AS_OF, generateGi } from '../generator';
import { runRules, type Tables } from '../rules';
import { buildConsole, isRecoverable } from '../service';
import { hardDataset } from '../hard';
import { buildContext, runTool, MARGIN_BASIS } from '../assistant/tools';

const ds = generateGi();
const clone = (t: Tables): Tables => JSON.parse(JSON.stringify(t));
const run = (t: Tables) => runRules(t, { asOf: AS_OF });
type Out = Record<string, never> & Record<string, unknown>;

describe('rows the rules cannot check are reported, not dropped', () => {
  it('reports nothing on the complete demo dataset', () => {
    expect(run(ds.tables).unchecked).toEqual([]);
  });
  it('reports orders of a customer without a tariff', () => {
    const t = clone(ds.tables);
    const cust = String(t.transport_orders[0].customer_id);
    t.tariffs = t.tariffs.filter((x) => x.party_id !== cust);
    const u = run(t).unchecked.filter((x) => x.reason === 'no_customer_tariff');
    const expected = new Set(t.transport_orders.filter((o) => o.customer_id === cust).map((o) => String(o.id)));
    expect(new Set(u.map((x) => x.ref_id))).toEqual(expected);
    expect(u[0].detail).toContain(cust);
  });
  it('reports subcontractor orders without a tariff', () => {
    const t = clone(ds.tables);
    const sub = String(t.transport_orders.find((o) => o.subcontractor_id)!.subcontractor_id);
    t.tariffs = t.tariffs.filter((x) => x.party_id !== sub);
    const u = run(t).unchecked.filter((x) => x.reason === 'no_subcontractor_tariff');
    expect(u.length).toBeGreaterThan(0);
    for (const x of u) expect(t.transport_orders.find((o) => o.id === x.ref_id)!.subcontractor_id).toBe(sub);
  });
  it('does not crash without FX rates: HUF rows are reported, EUR rows are still checked', () => {
    const t = clone(ds.tables);
    t.fx_rates = [];
    const res = run(t);
    expect(res.unchecked.some((x) => x.reason === 'no_fx_rate')).toBe(true);
    expect(res.anomalies.length).toBeGreaterThan(0);
    const again = run(t);
    expect(JSON.stringify(again)).toBe(JSON.stringify(res));
  });
});

describe('own double-issued invoice is a liability', () => {
  // The base demo has no outbound duplicate; the hard dataset plants one.
  const hard = hardDataset().tables;
  const res = run(hard);
  const dups = res.anomalies.filter((a) => a.type === 'duplicate_invoice');
  const invById = new Map(hard.invoices.map((i) => [String(i.id), i]));
  const liab = dups.filter((a) => a.liability);
  it('marks exactly the outbound duplicates', () => {
    expect(liab.length).toBeGreaterThan(0);
    for (const a of dups) expect(!!a.liability, a.title).toBe(invById.get(a.ref_id)!.direction === 'outbound');
  });
  it('keeps them out of the recoverable total in the assistant overview', () => {
    for (const a of liab) expect(isRecoverable(a)).toBe(false);
    const expected = res.anomalies.filter(isRecoverable).reduce((s, a) => s + a.exposure_eur, 0);
    const credit = liab.reduce((s, a) => s + a.exposure_eur, 0);
    const o = runTool(buildContext(hard), 'get_overview', {}) as Out;
    expect(o.recoverable_eur).toBeCloseTo(expected, 2);
    expect(o.credit_note_needed_eur).toBeCloseTo(credit, 2);
    expect(Number(o.exposure_eur)).toBeCloseTo(Number(o.recoverable_eur) + Number(o.credit_note_needed_eur) + Number(o.at_risk_estimated_eur), 1);
    expect((o.recoverable_by_type as { type: string; count: number }[]).find((x) => x.type === 'duplicate_invoice')?.count ?? 0).toBe(dups.length - liab.length);
  });
  it('console totals: nothing to credit on the base demo, recoverable matches the rule', async () => {
    const p = await buildConsole({ mode: 'generator' });
    const base = run(ds.tables).anomalies;
    expect(p.totals.creditNoteEur).toBe(0);
    expect(p.totals.recoverableEur).toBe(Math.round(base.filter(isRecoverable).reduce((s, a) => s + a.exposure_eur, 0)));
  });
});

describe('assistant economics', () => {
  it('names the margin basis wherever a margin is returned', () => {
    const ctx = buildContext(ds.tables);
    const sub = String(ds.tables.transport_orders.find((o) => o.subcontractor_id)!.subcontractor_id);
    expect((runTool(ctx, 'partner_profile', { partner: sub }) as Out).margin_basis).toBe(MARGIN_BASIS);
    expect((runTool(ctx, 'margin_ranking', { by: 'customer' }) as Out).margin_basis).toBe(MARGIN_BASIS);
    const od = runTool(ctx, 'order_details', { order_id: String(ds.tables.transport_orders[0].id) }) as Out;
    expect((od.economics_eur as Out).margin_basis).toBe(MARGIN_BASIS);
  });
  it('never converts with a made-up rate: orders without an FX rate are excluded and counted', () => {
    const t = clone(ds.tables);
    t.fx_rates = [];
    const ctx = buildContext(t);
    const huf = t.transport_orders.filter((o) => o.customer_currency !== 'EUR' || (o.subcontractor_id && o.subcontractor_currency !== 'EUR'));
    expect(huf.length).toBeGreaterThan(0);
    const r = runTool(ctx, 'margin_ranking', { by: 'month' }) as Out;
    expect(r.excluded_no_fx_rate).toBe(huf.length);
    const od = runTool(ctx, 'order_details', { order_id: String(huf[0].id) }) as Out;
    expect(od.economics_eur).toBeNull();
    expect(String(od.economics_note)).toContain('árfolyam');
  });
});

describe('console payload', () => {
  it('summarises unchecked rows by reason', async () => {
    const p = await buildConsole({ mode: 'generator' });
    expect(p.unchecked).toEqual({ total: 0, byReason: [] });
  });
});
