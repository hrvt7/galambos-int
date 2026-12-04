// A workbook can carry several exports, one per sheet. Each table-holding sheet is imported; cover and note
// sheets are skipped instead of being read as data.
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { generateGi } from '../generator';
import { messyExports } from '../messy';
import { parseCsv, parseXlsxSheets } from '../import/parse';
import { importFiles } from '../service';

async function workbook(sheets: { name: string; rows: (string | number)[][] }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('multi-sheet workbooks', async () => {
  const files = await messyExports(generateGi());
  const orders = parseCsv(String(files['megbizasok.csv']));
  const docs = parseCsv(String(files['dokumentumok.csv']));
  const buf = await workbook([
    { name: 'Tájékoztató', rows: [['Export: 2026-12-01'], ['Készítette: rendszer']] },
    { name: 'Megbízások', rows: [orders.headers, ...orders.rows] },
    { name: 'Üres', rows: [] },
    { name: 'Dokumentumok', rows: [docs.headers, ...docs.rows] },
  ]);

  it('returns every sheet that holds a table, in workbook order, and skips notes and empty sheets', async () => {
    const tables = await parseXlsxSheets(buf);
    expect(tables.map((t) => t.sheet)).toEqual(['Megbízások', 'Dokumentumok']);
    expect(tables[0].rows.length).toBe(orders.rows.length);
    expect(tables[1].headers).toEqual(docs.headers);
  });

  it('imports each sheet as its own source and names it after file and sheet', async () => {
    const { reports, tables } = await importFiles([{ name: 'export.xlsx', data: buf }]);
    expect(reports.map((r) => [r.file, r.entity])).toEqual([
      ['export.xlsx › Megbízások', 'transport_orders'],
      ['export.xlsx › Dokumentumok', 'documents'],
    ]);
    for (const r of reports) expect(r.missingRequired, r.file).toEqual([]);
    expect(tables.transport_orders.length).toBeGreaterThan(0);
    expect(tables.documents.length).toBeGreaterThan(0);
  });

  it('keeps the plain file name for a single-sheet workbook', async () => {
    const one = await workbook([{ name: 'Lap1', rows: [docs.headers, ...docs.rows.slice(0, 5)] }]);
    const { reports } = await importFiles([{ name: 'pod.xlsx', data: one }]);
    expect(reports.map((r) => r.file)).toEqual(['pod.xlsx']);
  });
});
