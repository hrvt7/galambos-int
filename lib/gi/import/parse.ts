// Step 1 of the import pipeline: turn a CSV or XLSX file into a header row + string cells.
import ExcelJS from 'exceljs';

export interface RawTable {
  headers: string[];
  rows: string[][];
  delimiter?: string;
  sheet?: string;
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
  const [headers = [], ...rows] = out;
  return { headers: headers.map((h) => h.trim()), rows, delimiter: d };
}

/** Reads the first non-empty worksheet. Dates come back as ISO, numbers as plain strings. */
export async function parseXlsx(buf: ArrayBuffer | Buffer): Promise<RawTable> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) return { headers: [], rows: [] };
  const cell = (v: ExcelJS.CellValue): string => {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') {
      if ('result' in v) return cell(v.result as ExcelJS.CellValue);
      if ('richText' in v) return v.richText.map((t) => t.text).join('');
      if ('text' in v) return String(v.text);
    }
    return String(v);
  };
  const all: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const vals: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) vals.push(cell(r.getCell(c).value));
    all.push(vals);
  });
  const [headers = [], ...rows] = all;
  return { headers: headers.map((h) => h.trim()), rows, sheet: ws.name };
}

export async function parseFile(name: string, data: Buffer): Promise<RawTable> {
  if (/\.xlsx$/i.test(name)) return parseXlsx(data);
  // CSV: UTF-8 first; if it has replacement chars, fall back to Windows-1250 (typical Hungarian exports)
  let text = new TextDecoder('utf-8').decode(data);
  if (text.includes('�')) text = new TextDecoder('windows-1250').decode(data);
  return parseCsv(text);
}
