// Turns the clean synthetic tables into realistically messy exports, the way a TMS, a telematics portal,
// an invoicing system and a document archive would hand them over. Used by tests and by the demo upload.
import ExcelJS from 'exceljs';
import seedrandom from 'seedrandom';
import type { GiDataset } from './generator';

type Row = Record<string, unknown>;
const huNum = (v: unknown, dec = 2) => Number(v).toLocaleString('hu-HU', { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/ /g, ' ');
const dotDate = (iso: unknown) => (iso ? `${String(iso).slice(0, 4)}.${String(iso).slice(5, 7)}.${String(iso).slice(8, 10)}.` : '');
const deDate = (iso: unknown) => (iso ? `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.${String(iso).slice(0, 4)}` : '');
const localTs = (iso: unknown) => {
  const p = new Intl.DateTimeFormat('de-AT', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(String(iso)));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('day')}.${g('month')}.${g('year')} ${g('hour')}:${g('minute')}`; // German telematics portal style
};
const csvCell = (v: string, d: string) => (/["\n\r]/.test(v) || v.includes(d) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (headers: string[], rows: string[][], d: string) => [headers, ...rows].map((r) => r.map((c) => csvCell(c, d)).join(d)).join('\r\n');

const EVENT_DE: Record<string, string> = {
  arrival_pickup: 'Ankunft Ladestelle', loading_start: 'Beladung Beginn', loading_end: 'Beladung Ende', departure_pickup: 'Abfahrt Ladestelle',
  arrival_delivery: 'Ankunft Entladestelle', unloading_start: 'Entladung Beginn', unloading_end: 'Entladung Ende', delivered: 'Zugestellt',
};
const LINE_HU: Record<string, string> = { freight: 'Fuvardíj', waiting: 'Várakozás', fuel_surcharge: 'Üzemanyag-pótdíj', other_surcharge: 'Egyéb pótdíj', fuel: 'Üzemanyag', toll: 'Útdíj', maintenance: 'Szerviz' };

export interface MessyExports {
  'megbizasok.csv': string; // TMS export, ; delimited, HU headers, comma decimals
  'telematika.csv': string; // telematics portal, comma delimited, German headers, local time
  'dokumentumok.csv': string; // document archive, tab delimited
  'szamlak.xlsx': Buffer; // invoicing system, Excel
  'koltsegek.csv': string; // fleet cost export (fuel card, tolls, driver, garage)
  'raktar.csv': string; // warehouse management system
  injected: { duplicateRows: number; brokenRows: number };
}

export async function messyExports(ds: GiDataset, seed = 'messy'): Promise<MessyExports> {
  const r = seedrandom(seed);
  const T = ds.tables as Record<string, Row[]>;
  let dupRows = 0, brokenRows = 0;
  // Adds exact repeats (exports often double rows on page breaks) and broken rows (manual edits).
  const dirty = (rows: string[][], dateCol: number) => {
    const out: string[][] = [];
    for (const row of rows) {
      out.push(row);
      if (r() < 0.01) { out.push([...row]); dupRows++; }
      if (r() < 0.004) { const b = [...row]; b[dateCol] = '31.02.2026'; out.push(b); brokenRows++; }
    }
    return out;
  };

  // TMS orders — shuffled columns, an extra "Megjegyzés" column, HU number format
  const oh = ['Megbízás szám', 'Felrakás dátuma', 'Ügyfél kód', 'Felrakó', 'Lerakó', 'Táv (km)', 'Vevői ár', 'Vevői deviza', 'Alvállalkozó', 'Alv. díj', 'Alv. deviza', 'Jármű', 'Státusz', 'Megjegyzés'];
  const orows = T.transport_orders.map((o) => [
    String(o.id), dotDate(o.planned_pickup), String(o.customer_id), String(o.origin_id), String(o.destination_id), String(o.distance_km),
    huNum(o.customer_price), o.customer_currency === 'HUF' ? 'Ft' : 'EUR', String(o.subcontractor_id ?? ''), o.subcontractor_cost == null ? '' : huNum(o.subcontractor_cost),
    o.subcontractor_currency == null ? '' : o.subcontractor_currency === 'HUF' ? 'Ft' : 'EUR', String(o.vehicle_id ?? ''), 'Teljesítve', r() < 0.05 ? 'sürgős; hívni előtte' : '',
  ]);

  // Telematics — German, local time, comma delimited, no own ids
  const eh = ['Auftrag', 'Ort', 'Ereignis', 'Zeitpunkt', 'Fahrer'];
  const erows = T.shipment_events.map((e) => [String(e.order_id), String(e.location_id), EVENT_DE[String(e.kind)], localTs(e.ts), '']);

  // Documents — tab delimited
  const dh = ['Dokumentum ID', 'Fuvarszám', 'Típus', 'CMR szám', 'Lerakás dátuma', 'Beérkezett', 'Aláírt', 'Megjegyzés'];
  const drows = T.documents.map((d) => [String(d.id), String(d.order_id), String(d.kind), String(d.doc_no), dotDate(d.delivery_date), dotDate(d.received_at), d.signed ? 'igen' : 'nem', String(d.remarks ?? '')]);

  // Invoices — Excel, one row per line, header fields repeated
  const invById = new Map(T.invoices.map((i) => [String(i.id), i]));
  const ih = ['Bizonylat ID', 'Irány', 'Partner típus', 'Partner kód', 'Számlaszám', 'Kelt', 'Teljesítés', 'Deviza', 'Sor', 'Fuvarszám', 'Tétel típus', 'Megnevezés', 'Mennyiség', 'Egységár', 'Nettó összeg'];
  const irows = T.invoice_lines.map((l) => {
    const i = invById.get(String(l.invoice_id))!;
    return [
      String(i.id), i.direction === 'outbound' ? 'Kimenő' : 'Bejövő', { customer: 'Vevő', subcontractor: 'Alvállalkozó', supplier: 'Szállító' }[String(i.counterparty_type)]!,
      String(i.counterparty_id), String(i.invoice_no), deDate(i.issue_date), deDate(i.service_date), String(i.currency), String(l.line_no), String(l.order_id ?? ''),
      LINE_HU[String(l.kind)], String(l.description), huNum(l.quantity), huNum(l.unit_price), huNum(l.amount),
    ];
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Számlák');
  ws.addRow(ih);
  for (const row of dirty(irows, 5)) ws.addRow(row);
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());

  const CAT_HU: Record<string, string> = { fuel: 'Üzemanyag', toll: 'Útdíj', driver: 'Sofőrköltség', maintenance: 'Szerviz' };
  const ch = ['Tétel ID', 'Dátum', 'Rendszám', 'Fuvarszám', 'Költségnem', 'Liter', 'Nettó összeg', 'Deviza'];
  const plate = new Map(T.vehicles.map((v) => [String(v.id), String(v.id)]));
  const crows = T.cost_items.map((x) => [String(x.id), dotDate(x.day), plate.get(String(x.vehicle_id)) ?? '', String(x.order_id ?? ''), CAT_HU[String(x.category)], x.liters == null ? '' : huNum(x.liters, 1), huNum(x.amount), String(x.currency)]);
  const WM_HU: Record<string, string> = { inbound: 'Bevét', outbound: 'Kiadás', relocation: 'Átrakás', packaging_out: 'Göngyöleg ki', packaging_return: 'Göngyöleg vissza' };
  const wh = ['Mozgás ID', 'Raktár', 'Ügyfél', 'Időpont', 'Mozgásnem', 'Cikk', 'Mennyiség', 'Raklap', 'Kapcsolódó mozgás', 'Vissza határidő'];
  const wrows = T.warehouse_movements.map((w) => [String(w.id), String(w.location_id), String(w.customer_id ?? ''), localTs(w.ts), WM_HU[String(w.kind)], String(w.item), String(w.qty), String(w.pallets ?? 0), String(w.ref_movement_id ?? ''), dotDate(w.expected_return)]);

  return {
    'koltsegek.csv': '\uFEFF' + toCsv(ch, dirty(crows, 1), ';'),
    'raktar.csv': '\uFEFF' + toCsv(wh, wrows, ';'),
    'megbizasok.csv': '﻿' + toCsv(oh, dirty(orows, 1), ';'),
    'telematika.csv': toCsv(eh, dirty(erows, 3), ','),
    'dokumentumok.csv': toCsv(dh, dirty(drows, 5), '\t'),
    'szamlak.xlsx': xlsx,
    injected: { duplicateRows: dupRows, brokenRows },
  };
}
