// Upload in two steps: the system proposes a column mapping (dictionary, then AI), the user confirms or corrects it,
// and only the confirmed mapping is applied. An AI proposal never takes effect on its own.
import { describe, expect, it } from 'vitest';
import { buildConsole, checkConfirmed, importFiles, proposeMappings, type ConfirmedSource } from '../service';

const csv = [
  'Fuvarszám;Megrendelő;Felrakó;Lerakó;Felrakás;Ár;Deviza;Furcsa oszlop',
  'ORD-1;C001;L01;L02;2026-10-01 08:00;100000;HUF;x',
  'ORD-2;C002;L01;L03;2026-10-02 09:00;200000;HUF;y',
].join('\n');
const files = [{ name: 'orders.csv', data: Buffer.from(csv, 'utf8') }];
const confirmFrom = (p: Awaited<ReturnType<typeof proposeMappings>>[number]): ConfirmedSource => ({
  entity: p.entity,
  mapping: Object.fromEntries(p.columns.map((c) => [c.header, c.field])),
  values: Object.fromEntries(p.aiValues.map((v) => [v.field, v.values])),
});

describe('propose', () => {
  it('marks where every proposal came from and shows samples, without importing anything', async () => {
    let calls = 0;
    const [p] = await proposeMappings(files, async () => { calls++; return { 'Furcsa oszlop': 'status' }; });
    expect(calls).toBe(1);
    expect(p.entity).toBe('transport_orders');
    expect(p.columns.find((c) => c.header === 'Fuvarszám')).toMatchObject({ field: 'id', from: 'dictionary' });
    expect(p.columns.find((c) => c.header === 'Furcsa oszlop')).toMatchObject({ field: 'status', from: 'ai', samples: ['x', 'y'] });
    expect(p.fields.find((f) => f.name === 'customer_id')).toMatchObject({ label: 'Ügyfél', required: true });
  });
});

describe('confirm', () => {
  it('applies exactly the confirmed mapping, and never calls the AI', async () => {
    const [p] = await proposeMappings(files);
    const conf = confirmFrom(p);
    conf.mapping['Furcsa oszlop'] = null; // the user skips it
    let calls = 0;
    const ai = async () => { calls++; return { 'Furcsa oszlop': 'status' }; };
    const { tables, reports } = await importFiles(files, ai, undefined, undefined, { 'orders.csv': conf });
    expect(calls).toBe(0);
    expect(reports[0].mapping.every((m) => m.source === 'saved')).toBe(true);
    expect(tables.transport_orders.map((r) => r.id)).toEqual(['ORD-1', 'ORD-2']);
    expect(tables.transport_orders[0].status).toBe('delivered');
  });

  it('a correction by the user wins over the proposal', async () => {
    const [p] = await proposeMappings(files);
    const conf = confirmFrom(p);
    conf.mapping['Felrakó'] = 'destination_id';
    conf.mapping['Lerakó'] = 'origin_id';
    const { tables } = await importFiles(files, undefined, undefined, undefined, { 'orders.csv': conf });
    expect(tables.transport_orders[0]).toMatchObject({ origin_id: 'L02', destination_id: 'L01' });
  });

  it('refuses a source without confirmation, a field used twice, and a missing required field', async () => {
    await expect(importFiles(files, undefined, undefined, undefined, {})).rejects.toThrow(/nincs jóváhagyott/);
    const [p] = await proposeMappings(files);
    const twice = confirmFrom(p);
    twice.mapping['Furcsa oszlop'] = 'id';
    expect(checkConfirmed(twice).join(' ')).toMatch(/több oszlophoz/);
    const missing = confirmFrom(p);
    missing.mapping['Ár'] = null;
    expect(checkConfirmed(missing).join(' ')).toMatch(/Vevői ár: kötelező/);
    await expect(importFiles(files, undefined, undefined, undefined, { 'orders.csv': missing })).rejects.toThrow(/kötelező/);
  });

  it('confirmed AI value translations are applied; without them the coded rows are rejected', async () => {
    const ev = [{ name: 'gps.csv', data: Buffer.from(['Fuvarszám;Hely;Esemény;Időpont', 'ORD-1;L01;K1;2026-10-01 08:00', 'ORD-1;L01;K2;2026-10-01 09:10'].join('\n'), 'utf8') }];
    const [p] = await proposeMappings(ev);
    expect(p.entity).toBe('shipment_events');
    const conf = confirmFrom(p);
    const without = await importFiles(ev, undefined, undefined, undefined, { 'gps.csv': conf });
    expect(without.tables.shipment_events ?? []).toEqual([]);
    expect(without.reports[0].stats.errors).toBe(2);
    const withValues = await importFiles(ev, undefined, undefined, undefined, { 'gps.csv': { ...conf, values: { kind: { K1: 'arrival_pickup', K2: 'loading_start' } } } });
    expect(withValues.tables.shipment_events.map((r) => r.kind)).toEqual(['arrival_pickup', 'loading_start']);
  });
});

describe('console', () => {
  it('an upload with confirmed mappings runs end to end', async () => {
    const [p] = await proposeMappings(files);
    const res = await buildConsole({ mode: 'upload', files, confirmed: { 'orders.csv': confirmFrom(p) } });
    expect(res.files[0]).toMatchObject({ file: 'orders.csv', entity: 'transport_orders' });
    expect(res.files[0].stats.ok).toBe(2);
  });
});
