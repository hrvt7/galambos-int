// Renders the customer's statement as the customer would send it: their layout, their codes, their words.
import ExcelJS from 'exceljs';
import type { Statement } from '../../lib/types';

const DIR_LABEL = { receipt: 'Átadva (szennyes)', dispatch: 'Visszakapva (tiszta)', scrap: 'Selejt (SJK)' } as const;

export async function renderStatementXlsx(st: Statement, customerName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = customerName;
  const ws = wb.addWorksheet('Egyenleg');

  ws.addRow([`${customerName} – Göngyöleg egyenlegkimutatás`]).font = { bold: true, size: 14 };
  ws.addRow([`Partner: Galambos Logistic · Időszak: ${st.periodFrom.replaceAll('-', '.')} – ${st.periodTo.replaceAll('-', '.')}`]);
  ws.addRow([]);
  const head = ws.addRow(['Cikk (saját kód)', 'Nyitó', 'Átadva', 'Visszakapva', 'Selejt', 'Záró egyenleg partnernél']);
  head.font = { bold: true };
  for (const s of st.summary) ws.addRow([s.customerCode, s.opening, s.received, s.returned, s.scrapped, s.closing]);
  ws.addRow([]);
  ws.addRow(['Bizonylatok']).font = { bold: true };
  const head2 = ws.addRow(['Dátum', 'Bizonylatszám', 'Mozgás', 'Cikk', 'Mennyiség (db)']);
  head2.font = { bold: true };
  for (const d of st.details) ws.addRow([d.date.replaceAll('-', '.'), d.docNo, DIR_LABEL[d.direction], d.customerCode, d.qty]);
  ws.columns.forEach((c) => (c.width = 22));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Plain-text view of a workbook for the LLM: one tab-separated line per row, every sheet. */
export async function xlsxToText(buf: Buffer | ArrayBuffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    out.push(`### Munkalap: ${ws.name}`);
    ws.eachRow((row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => (v === null || v === undefined ? '' : String(v)));
      out.push(vals.join('\t'));
    });
  });
  return out.join('\n');
}
