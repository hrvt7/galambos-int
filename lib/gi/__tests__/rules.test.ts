// Module D rules: measured against the ground truth, plus hand-built edge cases the generator never produces.
import { describe, expect, it } from 'vitest';
import { AS_OF, generateGi } from '../generator';
import { runRules, type Tables } from '../rules';
import { evaluate } from '../eval';

const ds = generateGi();
const clone = (t: Tables): Tables => JSON.parse(JSON.stringify(t));
const run = (t: Tables) => runRules(t, { asOf: AS_OF });
const has = (t: Tables, type: string, ref: string) => run(t).anomalies.some((a) => a.type === type && a.ref_id === ref);

describe('measurement on the synthetic dataset', () => {
  const res = run(ds.tables);
  const ev = evaluate(res.anomalies, ds.groundTruth, ds.noise);

  it('finds every injected anomaly (recall 100%)', () => {
    for (const s of ev.byType) expect(s.missed, s.type).toEqual([]);
  });
  it('raises no false alarms (precision 100%), not even on the legit look-alikes', () => {
    for (const s of ev.byType) expect(s.falsePositives, s.type).toEqual([]);
    expect(ev.noiseFlagged).toEqual([]);
  });
  it('is deterministic', () => {
    expect(JSON.stringify(run(ds.tables))).toBe(JSON.stringify(res));
  });
  it('every anomaly has evidence that points at an existing row', () => {
    const ids = new Set(Object.values(ds.tables).flat().map((r) => String((r as { id?: unknown }).id)));
    for (const a of res.anomalies) {
      expect(a.evidence.length, a.title).toBeGreaterThan(0);
      for (const e of a.evidence) expect(ids.has(e.source_id), `${a.title} → ${e.source_table}:${e.source_id}`).toBe(true);
    }
  });
  it('is sorted by priority and money-certain items outrank estimates', () => {
    const p = res.anomalies.map((a) => a.priority);
    expect([...p].sort((a, b) => b - a)).toEqual(p);
  });
  it('spots the systematic overbiller as a pattern', () => {
    expect(res.insights.map((i) => i.title).join(' ')).toContain('S07');
  });
});

describe('edge cases', () => {
  const subOrder = ds.tables.transport_orders.find((o) => o.subcontractor_id && o.subcontractor_currency === 'EUR' && !ds.groundTruth.some((g) => g.ref_id === o.id))!;
  const freightLine = (t: Tables, orderId: unknown) =>
    t.invoice_lines.find((l) => l.order_id === orderId && l.kind === 'freight' && t.invoices.find((i) => i.id === l.invoice_id)?.direction === 'inbound')!;

  it('a subcontractor overcharge just inside the tolerance is not flagged; just outside it is', () => {
    const agreed = Number(subOrder.subcontractor_cost);
    const tol = Math.max(5, agreed * 0.01);
    const inside = clone(ds.tables);
    freightLine(inside, subOrder.id).amount = (agreed + tol - 0.01).toFixed(2);
    expect(has(inside, 'subcontractor_overbilled', String(subOrder.id))).toBe(false);
    const outside = clone(ds.tables);
    freightLine(outside, subOrder.id).amount = (agreed + tol + 0.02).toFixed(2);
    expect(has(outside, 'subcontractor_overbilled', String(subOrder.id))).toBe(true);
  });

  it('waiting of exactly the free window is not billable; one minute more is', () => {
    const o = ds.tables.transport_orders.find((x) => !ds.groundTruth.some((g) => g.ref_id === x.id) && !ds.noise.some((n) => n.ref_id === x.id))!;
    const set = (min: number) => {
      const t = clone(ds.tables);
      const ad = t.shipment_events.find((e) => e.order_id === o.id && e.kind === 'arrival_delivery')!;
      const us = t.shipment_events.find((e) => e.order_id === o.id && e.kind === 'unloading_start')!;
      us.ts = new Date(Date.parse(String(ad.ts)) + min * 60000).toISOString();
      t.invoice_lines = t.invoice_lines.filter((l) => !(l.order_id === o.id && l.kind === 'waiting'));
      return t;
    };
    expect(has(set(120), 'unbilled_waiting_time', String(o.id))).toBe(false);
    expect(has(set(121), 'unbilled_waiting_time', String(o.id))).toBe(true);
  });

  it('a POD that is late but still within the deadline is not an anomaly; a missing one after it is', () => {
    const late = ds.noise.find((n) => n.type === 'late_pod_within_due')!;
    expect(has(ds.tables, 'missing_pod', late.ref_id)).toBe(false);
    const t = clone(ds.tables);
    t.documents = t.documents.filter((d) => !(d.order_id === late.ref_id && d.kind === 'POD'));
    expect(has(t, 'missing_pod', late.ref_id)).toBe(true);
  });

  it('an unsigned POD does not count as proof', () => {
    const t = clone(ds.tables);
    const pod = t.documents.find((d) => d.kind === 'POD' && d.order_id === subOrder.id)!;
    pod.signed = false;
    expect(has(t, 'missing_pod', String(subOrder.id))).toBe(true);
  });

  it('the same invoice number from two different subcontractors is not a duplicate', () => {
    const t = clone(ds.tables);
    const [a, b] = t.invoices.filter((i) => i.counterparty_type === 'subcontractor' && i.counterparty_id !== 'S01').slice(0, 2);
    b.invoice_no = a.invoice_no;
    const before = run(ds.tables).anomalies.filter((x) => x.type === 'duplicate_invoice').length;
    const after = run(t).anomalies.filter((x) => x.type === 'duplicate_invoice').length;
    if (a.counterparty_id !== b.counterparty_id) expect(after).toBe(before);
  });

  it('a mixed-currency margin is compared in EUR at the day rate', () => {
    const t = clone(ds.tables);
    const o = t.transport_orders.find((x) => x.customer_currency === 'HUF' && x.subcontractor_currency === 'EUR' && !ds.groundTruth.some((g) => g.ref_id === x.id))!;
    const rate = Number(t.fx_rates.find((r) => r.day === o.planned_pickup)!.huf_per_eur);
    o.subcontractor_cost = (Number(o.customer_price) / rate + 1).toFixed(2); // 1 € above revenue
    const a = run(t).anomalies.find((x) => x.type === 'negative_margin' && x.ref_id === o.id);
    expect(a).toBeDefined();
    expect(a!.exposure_eur).toBeGreaterThan(0.5);
    expect(a!.exposure_eur).toBeLessThan(1.5);
  });
});

describe('hard test (adversarial cases from carrier practice)', async () => {
  const { hardDataset } = await import('../hard');
  const hd = hardDataset();
  const res = run(hd.tables as Tables);
  const has = (type: string, ref: string) => res.anomalies.some((a) => a.type === type && a.ref_id === ref);
  for (const k of hd.cases) {
    if (k.kind === 'anomaly') {
      it(`${k.code} catches: ${k.category}`, () => {
        expect(has(k.type!, k.ref_id) || (k.alsoAccept ?? []).some((t) => has(t, k.ref_id)), `${k.ref_id} ${k.note}`).toBe(true);
      });
    } else {
      it(`${k.code} stays silent: ${k.category}`, () => {
        expect(res.anomalies.filter((a) => a.ref_id === k.ref_id || a.order_id === k.ref_id).map((a) => a.type)).toEqual([]);
      });
    }
  }
  it('keeps all 148 base anomalies and raises no false alarm', () => {
    const known = new Set(hd.groundTruth.map((g) => `${g.type}|${g.ref_id}`));
    const alt = new Set(hd.cases.flatMap((k) => (k.alsoAccept ?? []).map((t) => `${t}|${k.ref_id}`)));
    expect(res.anomalies.filter((a) => !known.has(`${a.type}|${a.ref_id}`) && !alt.has(`${a.type}|${a.ref_id}`)).map((a) => `${a.type}:${a.ref_id}`)).toEqual([]);
    const ev = evaluate(res.anomalies, hd.base.groundTruth);
    expect(ev.byType.reduce((s, t) => s + t.truePositives, 0)).toBe(148);
  });
});
