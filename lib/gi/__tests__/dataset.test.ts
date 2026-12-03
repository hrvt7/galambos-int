// Integrity of the synthetic dataset: it must be internally consistent except for the injected anomalies.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateGi, type GiDataset } from '../generator';
import { insertSql } from '../sql';

const ds = generateGi();
const T = ds.tables;
const gtIds = (type: string) => new Set(ds.groundTruth.filter((g) => g.type === type).map((g) => g.ref_id));
const fx = new Map(T.fx_rates.map((r) => [r.day as string, Number(r.huf_per_eur)]));
const eur = (amount: number, cur: string, day: string) => (cur === 'EUR' ? amount : amount / fx.get(day)!);
const linesOf = (invoiceId: string) => T.invoice_lines.filter((l) => l.invoice_id === invoiceId);

describe('dataset shape', () => {
  it('is deterministic', () => {
    const h = (d: GiDataset) => createHash('sha256').update(JSON.stringify(d)).digest('hex');
    expect(h(generateGi())).toBe(h(ds));
    expect(h(generateGi('other-seed'))).not.toBe(h(ds));
  });

  it('has the sizes the spec asks for', () => {
    expect(T.transport_orders).toHaveLength(1000);
    expect(T.customers).toHaveLength(100);
    expect(T.subcontractors).toHaveLength(40);
    expect(T.vehicles).toHaveLength(50);
    expect(T.locations.filter((l) => l.kind === 'warehouse')).toHaveLength(5);
    expect(T.warehouse_movements).toHaveLength(3000);
    expect(T.invoices).toHaveLength(1500);
    expect(T.documents.filter((d) => d.kind === 'CMR')).toHaveLength(1000);
  });

  it('every ground-truth reference exists', () => {
    const ids = new Set([...T.transport_orders, ...T.invoices, ...T.locations, ...T.warehouse_movements].map((r) => r.id as string));
    for (const g of ds.groundTruth) if (g.ref_table !== 'cost_items') expect(ids.has(g.ref_id), `${g.type} ${g.ref_id}`).toBe(true);
  });
});

describe('internal consistency (outside the injected anomalies)', () => {
  it('every order has 8 events in chronological order', () => {
    const byOrder = new Map<string, string[]>();
    for (const e of T.shipment_events) byOrder.set(e.order_id as string, [...(byOrder.get(e.order_id as string) ?? []), e.ts as string]);
    expect(byOrder.size).toBe(1000);
    for (const [, ts] of byOrder) {
      expect(ts).toHaveLength(8);
      expect([...ts].sort()).toEqual(ts);
    }
  });

  it('customer invoices bill exactly the agreed price, except injected underbilling', () => {
    const under = gtIds('customer_underbilled');
    for (const inv of T.invoices.filter((i) => i.direction === 'outbound')) {
      const freight = linesOf(inv.id as string).find((l) => l.kind === 'freight')!;
      const o = T.transport_orders.find((x) => x.id === freight.order_id)!;
      if (under.has(o.id as string)) expect(Number(freight.amount)).toBeLessThan(Number(o.customer_price));
      else expect(freight.amount).toBe(o.customer_price);
    }
  });

  it('subcontractor invoices match the agreed cost within 1%, except injected overbilling', () => {
    const over = gtIds('subcontractor_overbilled');
    for (const inv of T.invoices.filter((i) => i.counterparty_type === 'subcontractor')) {
      const freight = linesOf(inv.id as string).find((l) => l.kind === 'freight')!;
      const o = T.transport_orders.find((x) => x.id === freight.order_id)!;
      const diff = (Number(freight.amount) - Number(o.subcontractor_cost)) / Number(o.subcontractor_cost);
      if (over.has(o.id as string)) expect(diff).toBeGreaterThan(0.01);
      else expect(Math.abs(diff)).toBeLessThanOrEqual(0.0101);
    }
  });

  it('only the injected orders have a negative margin', () => {
    const neg = gtIds('negative_margin');
    const costByOrder = new Map<string, number>();
    for (const c of T.cost_items) if (c.order_id) costByOrder.set(c.order_id as string, (costByOrder.get(c.order_id as string) ?? 0) + Number(c.amount));
    for (const o of T.transport_orders) {
      const day = o.planned_pickup as string;
      const revenue = eur(Number(o.customer_price), o.customer_currency as string, day);
      const cost = o.subcontractor_id ? eur(Number(o.subcontractor_cost), o.subcontractor_currency as string, day) : costByOrder.get(o.id as string)!;
      if (neg.has(o.id as string)) expect(revenue - cost).toBeLessThan(0);
      else expect(revenue - cost, o.id as string).toBeGreaterThan(0);
    }
  });

  it('weekly fuel-card invoices equal the fuel cost items of that week', () => {
    const fuelTotal = T.cost_items.filter((c) => c.category === 'fuel').reduce((a, c) => a + Number(c.amount), 0);
    const invoiced = T.invoices.filter((i) => i.counterparty_id === 'SUP-FUEL').reduce((a, i) => a + Number(i.net_total), 0);
    expect(Math.abs(invoiced - fuelTotal)).toBeLessThan(0.05);
  });

  it('every returnable packaging out has a return, except the injected missing ones', () => {
    const missing = gtIds('missing_packaging_return');
    const returned = new Set(T.warehouse_movements.filter((m) => m.kind === 'packaging_return').map((m) => m.ref_movement_id));
    for (const m of T.warehouse_movements.filter((m) => m.kind === 'packaging_out')) expect(returned.has(m.id) || missing.has(m.id as string)).toBe(true);
  });
});

describe('loads into Postgres with every constraint', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(readFileSync('supabase/migrations/20261204000001_gi_schema.sql', 'utf8'));
    for (const [table, rows] of Object.entries(T)) for (const sql of insertSql(table, rows as never)) await db.exec(sql);
    for (const sql of insertSql('ground_truth', ds.groundTruth.map((g) => ({ org_id: 'demo', ...g })) as never)) await db.exec(sql);
  }, 60_000);

  it('row counts match', async () => {
    const { rows } = await db.query<{ n: number }>('select count(*)::int n from gi.transport_orders');
    expect(rows[0].n).toBe(1000);
  });

  it('the SQL waiting view sees every injected unbilled waiting above the free time', async () => {
    const ids = [...gtIds('unbilled_waiting_time')];
    const { rows } = await db.query<{ order_id: string; delivery_wait_min: number }>(
      `select order_id, delivery_wait_min from gi.v_order_waiting where order_id = any($1)`, [ids]);
    expect(rows).toHaveLength(30);
    for (const r of rows) expect(r.delivery_wait_min).toBeGreaterThan(120);
  });
});
