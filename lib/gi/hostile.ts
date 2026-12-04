// HOSTILE FORMATS – the same data as other real systems would export it, in shapes the importer has not seen:
// a Windows-1250 TMS export with abbreviated headers and German number format, an English telematics feed in UTC,
// an Excel invoice list with title rows above the header and real date/number cells, and a comma-separated
// document archive with multi-line remarks and "X" for signed.
import ExcelJS from 'exceljs';

type Row = Record<string, unknown>;
const deNum = (v: unknown) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const spaced = (iso: unknown) => (iso ? `${String(iso).slice(0, 4)}. ${String(iso).slice(5, 7)}. ${String(iso).slice(8, 10)}.` : '');
const q = (v: string, d: string) => (/["\n\r]/.test(v) || v.includes(d) ? `"${v.replace(/"/g, '""')}"` : v);
const csv = (h: string[], rows: string[][], d: string) => [h, ...rows].map((r) => r.map((x) => q(x, d)).join(d)).join('\r\n');

/** Encodes a string as Windows-1250 (enough for Hungarian accents). */
function win1250(s: string): Buffer {
  const map: Record<string, number> = { 'Á': 0xc1, 'É': 0xc9, 'Í': 0xcd, 'Ó': 0xd3, 'Ö': 0xd6, 'Ő': 0xd5, 'Ú': 0xda, 'Ü': 0xdc, 'Ű': 0xdb, 'á': 0xe1, 'é': 0xe9, 'í': 0xed, 'ó': 0xf3, 'ö': 0xf6, 'ő': 0xf5, 'ú': 0xfa, 'ü': 0xfc, 'ű': 0xfb, 'ä': 0xe4, 'Ä': 0xc4, 'ß': 0xdf, 'š': 0x9a, 'Š': 0x8a, 'ž': 0x9e, 'č': 0xe8, 'Č': 0xc8, 'ť': 0x9d, 'ľ': 0xbe, 'ý': 0xfd, 'ô': 0xf4, 'ň': 0xf2 };
  return Buffer.from([...s].map((ch) => (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : map[ch] ?? 0x3f)));
}

const EVENT_EN: Record<string, string> = {
  arrival_pickup: 'Arrived at pickup', loading_start: 'Loading started', loading_end: 'Loading finished', departure_pickup: 'Departed pickup',
  arrival_delivery: 'Arrived at delivery', unloading_start: 'Unloading started', unloading_end: 'Unloading finished', delivered: 'Delivered',
};
const KIND_HU: Record<string, string> = { freight: 'Fuvardíj', waiting: 'Állásidő', fuel_surcharge: 'Üzemanyag-pótdíj', other_surcharge: 'Egyéb pótdíj', fuel: 'Üzemanyag', toll: 'Útdíj', maintenance: 'Javítás' };

const EVENT_CODE: Record<string, string> = {
  arrival_pickup: 'ARR_PU', loading_start: 'LOAD_BEG', loading_end: 'LOAD_END', departure_pickup: 'DEP_PU',
  arrival_delivery: 'ARR_DEL', unloading_start: 'UNLOAD_BEG', unloading_end: 'UNLOAD_END', delivered: 'POD_OK',
};

/** variant 'v2': headers and codes the dictionary has never seen (Slovak TMS, coded telematics events). */
export async function hostileExports(T: Record<string, Row[]>, variant: 'v1' | 'v2' = 'v1'): Promise<{ name: string; data: Buffer }[]> {
  const v2 = variant === 'v2';
  // 1. TMS: Windows-1250, ';', abbreviated headers, German numbers (1.234,56), status words
  const oh = v2
    ? ['Číslo zákazky', 'Dátum nakládky', 'Zákazník', 'Nakládka', 'Vykládka', 'Vzdialenosť', 'Cena pre zákazníka', 'Mena', 'Dopravca', 'Cena dopravcu', 'Mena dopravcu', 'Vozidlo', 'Stav']
    : ['Megb.sz.', 'Dátum', 'Ügyfél', 'Felrakó hely', 'Lerakó hely', 'Km', 'Eladási ár', 'Pénznem', 'Alváll.', 'Alváll. díj', 'Alváll. pénznem', 'Saját jármű', 'Állapot'];
  const orows = T.transport_orders.map((o) => [String(o.id), String(o.planned_pickup).split('-').reverse().join('.'), String(o.customer_id), String(o.origin_id), String(o.destination_id), String(o.distance_km), deNum(o.customer_price), String(o.customer_currency), String(o.subcontractor_id ?? ''), o.subcontractor_cost == null ? '' : deNum(o.subcontractor_cost), String(o.subcontractor_currency ?? ''), String(o.vehicle_id ?? ''), v2 ? 'Uzavretá' : 'Lezárt']);

  // 2. Telematics: English, ISO UTC, event codes as phrases
  const eh = v2 ? ['Zákazka', 'Miesto', 'Udalosť', 'Čas UTC', 'Km stav'] : ['Order Ref', 'Stop ID', 'Event', 'Timestamp (UTC)', 'Odometer'];
  const erows = T.shipment_events.map((e) => [String(e.order_id), String(e.location_id), (v2 ? EVENT_CODE : EVENT_EN)[String(e.kind)], new Date(String(e.ts)).toISOString().replace('.000Z', 'Z'), '']);

  // 3. Documents: comma, multi-line quoted remarks, "X" = signed, spaced dates
  const dh = ['Dok. azonosító', 'Fuvar', 'Fajta', 'Bizonylatszám', 'Teljesítés', 'Iktatva', 'Aláírva', 'Megjegyzés'];
  const drows = T.documents.map((d) => [String(d.id), String(d.order_id), String(d.kind), String(d.doc_no), spaced(d.delivery_date), spaced(d.received_at), d.signed ? 'X' : '', d.remarks ? `Sofőr:\n${d.remarks}` : '']);

  // 4. Invoices: Excel with two title rows and a blank row above the header, real Date and number cells
  const inv = new Map(T.invoices.map((i) => [String(i.id), i]));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Lista');
  ws.addRow(['Számlalista – 2026. június–november']);
  ws.addRow(['Lekérdezve: 2026.12.01. 08:14']);
  ws.addRow([]);
  ws.addRow(['Belső ID', 'Irány', 'Partner típus', 'Partner', 'Számlaszám', 'Kelt', 'Teljesítés', 'Deviza', 'Sor', 'Fuvarszám', 'Tétel', 'Megnevezés', 'Menny.', 'Egységár', 'Nettó']);
  for (const l of T.invoice_lines) {
    const i = inv.get(String(l.invoice_id))!;
    ws.addRow([String(i.id), i.direction === 'outbound' ? 'Kimenő' : 'Bejövő', { customer: 'Vevő', subcontractor: 'Alvállalkozó', supplier: 'Szállító' }[String(i.counterparty_type)], String(i.counterparty_id), String(i.invoice_no),
      new Date(`${i.issue_date}T00:00:00Z`), new Date(`${i.service_date}T00:00:00Z`), String(i.currency), Number(l.line_no), String(l.order_id ?? ''), KIND_HU[String(l.kind)], String(l.description), Number(l.quantity), Number(l.unit_price), Number(l.amount)]);
  }
  const cost = ['Dátum;Jármű;Fuvar;Kategória;Liter;Összeg;Deviza', ...T.cost_items.map((x) => [spaced(x.day), String(x.vehicle_id ?? ''), String(x.order_id ?? ''), { fuel: 'tankolás', toll: 'útdíj', driver: 'bérköltség', maintenance: 'javítás' }[String(x.category)], x.liters == null ? '' : String(x.liters).replace('.', ','), deNum(x.amount), String(x.currency)].join(';'))].join('\r\n');
  const wm = ['Bizonylat,Raktár,Vevő,Dátum idő,Mozgásnem,Megnevezés,Darab,Hivatkozás,Vissza határidő', ...T.warehouse_movements.map((w) => [String(w.id), String(w.location_id), String(w.customer_id ?? ''), new Date(String(w.ts)).toISOString().replace('.000Z', 'Z'), { inbound: 'beérkezés', outbound: 'kiszállítás', relocation: 'átrakás', packaging_out: 'göngyöleg kiadás', packaging_return: 'göngyöleg visszavét' }[String(w.kind)], String(w.item), String(w.qty), String(w.ref_movement_id ?? ''), spaced(w.expected_return)].map((x) => q(x ?? '', ',')).join(','))].join('\r\n');
  return [
    { name: 'koltseg_export.csv', data: win1250(cost) },
    { name: 'wms_mozgasok.csv', data: Buffer.from(wm, 'utf8') },
    { name: v2 ? 'zakazky_export.csv' : 'TMS_export_2026H2.csv', data: win1250(csv(oh, orows, ';')) },
    { name: v2 ? 'telematika_kody.csv' : 'fleet_events_utc.csv', data: Buffer.from(csv(eh, erows, ','), 'utf8') },
    { name: 'archivum.csv', data: Buffer.from(csv(dh, drows, ','), 'utf8') },
    { name: 'szamlalista.xlsx', data: Buffer.from(await wb.xlsx.writeBuffer()) },
  ];
}
