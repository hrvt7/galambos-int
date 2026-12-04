// Step 1 of the import pipeline: turn a CSV or XLSX file into a header row + string cells.
import ExcelJS from 'exceljs';

/** Exports often put a title, a query date and a blank line above the real header. The header is the first row
 *  that is (nearly) as wide as the table and made of text, not numbers or dates. */
export function findHeaderRow(rows: string[][]): number {
  const look = rows.slice(0, 15);
  const width = Math.max(0, ...rows.slice(0, 60).map((r) => r.filter((c) => c.trim()).length));
  for (let i = 0; i < look.length; i++) {
    const cells = look[i].filter((c) => c.trim());
    const texty = cells.filter((c) => !/^[-+]?[\d.,\s/:]+$/.test(c.trim()) && !/^\d{4}-\d{2}-\d{2}T/.test(c)).length;
    if (cells.length >= Math.max(2, Math.ceil(width * 0.6)) && texty >= cells.length * 0.8) return i;
  }
  return 0;
}
const splitHeader = (all: string[][]) => {
  const h = findHeaderRow(all);
  return { headers: (all[h] ?? []).map((x) => x.trim()), rows: all.slice(h + 1), skipped: h };
};

export interface RawTable {
  headers: string[];
  rows: string[][];
  delimiter?: string;
  sheet?: string;
  skipped?: number; // title rows skipped above the header
}

/** Sniffs the delimiter (; , tab |) from the first lines, outside quotes. */
export function sniffDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  const cands = [';', ',', '\t', '|'];
  let best = ',', bestScore = -1;
  for (const d of cands) {
    const counts = lines.map((l) => {
      let n = 0, q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === d && !q) n++;
      }
      return n;
    });
    if (!counts[0]) continue;
    const consistent = counts.filter((n) => n === counts[0]).length;
    const score = consistent * 100 + counts[0];
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

/** RFC-4180-ish CSV parser: quotes, escaped quotes, newlines inside quotes, BOM. */
export function parseCsv(input: string, delimiter?: string): RawTable {
  const text = input.replace(/^﻿/, '');
  const d = delimiter ?? sniffDelimiter(text);
  const out: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) out.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) out.push(row);
  return { ...splitHeader(out), delimiter: d };
}

const xlsxCell = (v: ExcelJS.CellValue): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('result' in v) return xlsxCell(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
  }
  return String(v);
};

/** Every worksheet that holds a table (a header of at least two columns and at least one data row), in workbook
 *  order. Notes or cover sheets are skipped. Dates come back as ISO, numbers as plain strings. */
export async function parseXlsxSheets(buf: ArrayBuffer | Buffer): Promise<RawTable[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const out: RawTable[] = [];
  for (const ws of wb.worksheets) {
    if (ws.actualRowCount === 0) continue;
    const all: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (r) => {
      const vals: string[] = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(xlsxCell(r.getCell(c).value));
      if (vals.some((x) => x.trim())) all.push(vals);
    });
    const t = { ...splitHeader(all), sheet: ws.name };
    if (t.headers.filter((h) => h).length >= 2 && t.rows.length >= 1) out.push(t);
  }
  return out;
}

/** The first table of a workbook (kept for callers that expect one table per file). */
export async function parseXlsx(buf: ArrayBuffer | Buffer): Promise<RawTable> {
  return (await parseXlsxSheets(buf))[0] ?? { headers: [], rows: [] };
}

/** All tables of a file: one for a CSV, one per table-holding worksheet for an XLSX. */
export async function parseFileTables(name: string, data: Buffer): Promise<RawTable[]> {
  if (/\.xlsx$/i.test(name)) return parseXlsxSheets(data);
  return [await parseFile(name, data)];
}

export async function parseFile(name: string, data: Buffer): Promise<RawTable> {
  if (/\.xlsx$/i.test(name)) return parseXlsx(data);
  // CSV: UTF-8 first; if it has replacement chars, fall back to Windows-1250 (typical Hungarian exports)
  let text = new TextDecoder('utf-8').decode(data);
  if (text.includes('�')) text = new TextDecoder('windows-1250').decode(data);
  return parseCsv(text);
}
