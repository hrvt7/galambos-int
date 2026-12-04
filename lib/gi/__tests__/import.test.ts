// Import pipeline: unit tests for the parsers, then a full round trip from messy exports back to the rules.
import { describe, expect, it } from 'vitest';
import { AS_OF, generateGi } from '../generator';
import { messyExports } from '../messy';
import { parseCsv, parseFile, sniffDelimiter } from '../import/parse';
import { detectDecimal, parseDate, parseMoney, parseNumber, parseTimestamp } from '../import/normalize';
import { autoMap, importTable, profileColumns } from '../import/pipeline';
import { ENTITIES } from '../import/schema';
import { toTables } from '../import/load';
import { runRules } from '../rules';
import { evaluate } from '../eval';

describe('normalizers', () => {
  it('reads Hungarian, German and English number formats', () => {
    expect(parseMoney('1 234,56', ',')).toEqual({ ok: true, value: '1234.56' });
    expect(parseMoney('1.234,56', ',')).toEqual({ ok: true, value: '1234.56' });
    expect(parseMoney('1,234.56', '.')).toEqual({ ok: true, value: '1234.56' });
    expect(parseMoney('123 400 Ft', ',')).toEqual({ ok: true, value: '123400.00' });
    expect(parseMoney('(45,00)', ',')).toEqual({ ok: true, value: '-45.00' });
    expect(parseNumber('abc').ok).toBe(false);
  });
  it('decides the decimal separator per column', () => {
    expect(detectDecimal(['1 234,56', '12,00', '7'])).toBe(',');
    expect(detectDecimal(['1,234.56', '12.00'])).toBe('.');
    expect(detectDecimal(['1.234.567'])).toBe(',');
  });
  it('reads the usual date forms and rejects impossible dates', () => {
    for (const v of ['2026-11-03', '2026.11.03.', '2026. 11. 03.', '03.11.2026', '03/11/2026', '46329']) expect(parseDate(v), v).toEqual({ ok: true, value: '2026-11-03' });
    expect(parseDate('31.02.2026').ok).toBe(false);
    expect(parseDate('tegnap').ok).toBe(false);
  });
  it('reads local timestamps in Budapest time, across DST', () => {
    expect(parseTimestamp('03.11.2026 14:05')).toEqual({ ok: true, value: '2026-11-03T13:05:00.000Z' }); // winter, +1
    expect(parseTimestamp('2026.07.03. 14:05')).toEqual({ ok: true, value: '2026-07-03T12:05:00.000Z' }); // summer, +2
    expect(parseTimestamp('2026-07-03T12:05:00Z')).toEqual({ ok: true, value: '2026-07-03T12:05:00.000Z' });
  });
});

describe('parsing and mapping', () => {
  it('sniffs delimiters and handles quotes, BOM and embedded separators', () => {
    expect(sniffDelimiter('a;b;c\n1;2;3')).toBe(';');
    const t = parseCsv('﻿Megbízás szám;Megjegyzés\nORD-1;"hívni; előtte ""sürgős"""\n');
    expect(t.headers).toEqual(['Megbízás szám', 'Megjegyzés']);
    expect(t.rows[0][1]).toBe('hívni; előtte "sürgős"');
  });
  it('maps HU headers onto the order schema and ignores unknown columns', () => {
    const t = parseCsv('Megbízás szám;Ügyfél kód;Felrakó;Lerakó;Felrakás dátuma;Vevői ár;Vevői deviza;Sofőr neve\nORD-1;C001;WH-GYR;LOC-C002;2026.11.03.;1 200,00;EUR;Kiss Pál\n');
    const map = autoMap(ENTITIES.transport_orders, profileColumns(t));
    expect(Object.fromEntries(map.map((m) => [m.header, m.field]))).toMatchObject({ 'Megbízás szám': 'id', 'Ügyfél kód': 'customer_id', 'Vevői ár': 'customer_price', 'Sofőr neve': null });
  });
  it('stops with a clear message when a required column cannot be mapped', async () => {
    const res = await importTable(parseCsv('Valami;Más\n1;2\n'), { entity: 'transport_orders' });
    expect(res.missingRequired).toContain('id');
    expect(res.records).toHaveLength(0);
  });
  it('uses a saved mapping and AI suggestions only for columns the dictionary does not know', async () => {
    const csv = 'Az;Kunde-Nr;Von;Nach;Tag;Erlös;Cur\nORD-1;C001;WH-GYR;LOC-C002;2026-11-03;100.00;EUR\n';
    const res = await importTable(parseCsv(csv), {
      entity: 'transport_orders',
      savedMapping: { Az: 'id' },
      suggest: async () => ({ Von: 'origin_id', Nach: 'destination_id', Tag: 'planned_pickup', 'Erlös': 'customer_price', Cur: 'customer_currency', Az: 'customer_id' }),
    });
    expect(res.missingRequired).toEqual([]);
    expect(res.mapping.find((m) => m.header === 'Az')!.source).toBe('saved');
    expect(res.mapping.find((m) => m.header === 'Von')!.source).toBe('ai');
    expect(res.records[0]).toMatchObject({ id: 'ORD-1', customer_id: 'C001', customer_price: '100.00' });
  });
});

describe('round trip: messy exports → import → rules', async () => {
  const ds = generateGi();
  const files = await messyExports(ds);
  const jobs: [string, string][] = [['megbizasok.csv', 'transport_orders'], ['telematika.csv', 'shipment_events'], ['dokumentumok.csv', 'documents'], ['szamlak.xlsx', 'invoice_lines'], ['koltsegek.csv', 'cost_items'], ['raktar.csv', 'warehouse_movements']];
  const results = await Promise.all(jobs.map(async ([name, entity]) => {
    const data = files[name as keyof typeof files];
    return importTable(await parseFile(name, typeof data === 'string' ? Buffer.from(data, 'utf8') : (data as Buffer)), { entity });
  }));
  const imported = toTables(results, 'demo');

  it('maps every file without manual help', () => {
    for (const r of results) expect(r.missingRequired, r.entity).toEqual([]);
  });
  it('rejects exactly the broken rows and drops exactly the repeated rows', () => {
    const errRows = results.reduce((a, r) => a + r.stats.errors, 0);
    const dups = results.reduce((a, r) => a + r.stats.duplicates, 0);
    expect(errRows).toBe(files.injected.brokenRows);
    expect(dups).toBe(files.injected.duplicateRows);
    for (const r of results) for (const d of r.duplicates) expect(d.conflicting).toBe(false);
  });
  it('restores every business row exactly', () => {
    const T = ds.tables;
    expect(imported.transport_orders).toHaveLength(T.transport_orders.length);
    expect(imported.shipment_events).toHaveLength(T.shipment_events.length);
    expect(imported.documents).toHaveLength(T.documents.length);
    expect(imported.invoices).toHaveLength(T.invoices.length);
    expect(imported.invoice_lines).toHaveLength(T.invoice_lines.length);
    const o = new Map(imported.transport_orders.map((x) => [x.id, x]));
    for (const x of T.transport_orders) {
      const y = o.get(x.id)!;
      for (const k of ['customer_id', 'subcontractor_id', 'vehicle_id', 'origin_id', 'destination_id', 'planned_pickup', 'distance_km', 'customer_price', 'customer_currency', 'subcontractor_cost', 'subcontractor_currency'])
        expect(y[k], `${x.id}.${k}`).toEqual(x[k as keyof typeof x]);
    }
    const ts = new Set(imported.shipment_events.map((e) => `${e.order_id}|${e.kind}|${e.ts}`));
    for (const e of T.shipment_events) expect(ts.has(`${e.order_id}|${e.kind}|${new Date(String(e.ts)).toISOString()}`)).toBe(true);
  });
  it('the rules find the same 148 anomalies on imported data, with no false alarms', () => {
    const tables = { ...ds.tables, ...imported };
    const res = runRules(tables, { asOf: AS_OF });
    const ev = evaluate(res.anomalies, ds.groundTruth, ds.noise);
    expect(ev.total.recall).toBe(1);
    expect(ev.total.precision).toBe(1);
  });
});

describe('hostile formats', () => {
  it('finds the header below title rows and a blank line', async () => {
    const { findHeaderRow } = await import('../import/parse');
    expect(findHeaderRow([['Számlalista – 2026'], ['Lekérdezve: 2026.12.01. 08:14'], [], ['Számlaszám', 'Kelt', 'Nettó'], ['A-1', '2026-11-03', '100']])).toBe(3);
    expect(findHeaderRow([['Számlaszám', 'Kelt', 'Nettó'], ['A-1', '2026-11-03', '100']])).toBe(0);
  });
  it('lets the AI translate unknown coded values, but only onto allowed codes', async () => {
    const t = parseCsv('Auftrag;Ort;Ereignis;Zeitpunkt\nORD-1;WH-GYR;ARR_PU;03.11.2026 08:00\nORD-1;WH-GYR;XYZ;03.11.2026 09:00\n');
    const res = await importTable(t, {
      entity: 'shipment_events',
      suggestValues: async ({ values }) => Object.fromEntries(values.map((v) => [v, v === 'ARR_PU' ? 'arrival_pickup' : 'not_a_code'])),
    });
    expect(res.records).toHaveLength(1);
    expect(res.records[0].kind).toBe('arrival_pickup');
    expect(res.errors[0].message).toContain('XYZ');
    expect(res.mapping.find((m) => m.field === 'kind')!.aiValues).toEqual({ ARR_PU: 'arrival_pickup' });
  });
  it('the v1 hostile exports import fully from the dictionary alone', async () => {
    const { hardDataset } = await import('../hard');
    const { hostileExports } = await import('../hostile');
    const { importFiles } = await import('../service');
    const imp = await importFiles(await hostileExports(hardDataset().tables));
    for (const r of imp.reports) expect(r.missingRequired, r.file).toEqual([]);
    expect(imp.reports.reduce((s, r) => s + r.stats.errors, 0)).toBe(0);
  });
});
