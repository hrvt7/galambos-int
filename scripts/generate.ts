import seedrandom from 'seedrandom';
import { ALIASES, CUSTOMERS } from '../lib/masterdata';
import { ledgerAt, pendingWashRejects } from '../lib/reconcile/ledger';
import type {
  InjectedError,
  Movement,
  Statement,
  StatementDetail,
  StatementSummaryLine,
  WashRun,
} from '../lib/types';
import { DIRECTION_SIGN } from '../lib/types';

export interface Dataset {
  customerId: string;
  historyFrom: string;
  periodFrom: string;
  periodTo: string;
  opening: Record<string, number>;
  movements: Movement[];
  washRuns: WashRun[];
  statement: Statement;
  injected: InjectedError[];
}

const DAILY_VOLUME: Record<string, number> = {
  KLT3215: 120,
  KLT4315: 150,
  KLT6420: 90,
  GLT1208: 12,
  GBOX: 6,
};
const OPENING: Record<string, number> = { KLT3215: 2000, KLT4315: 2500, KLT6420: 1500, GLT1208: 200, GBOX: 120 };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) out.push(iso(d));
  return out;
};
const weekday = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday

export function generate(opts: { seed?: string; historyFrom?: string; periodFrom?: string; periodTo?: string; injectErrors?: boolean } = {}): Dataset {
  const {
    seed = '2026',
    historyFrom = '2026-09-01',
    periodFrom = '2026-11-01',
    periodTo = '2026-11-30',
    injectErrors = true,
  } = opts;
  const rng = seedrandom(seed);
  const between = (lo: number, hi: number) => lo + rng() * (hi - lo);
  const around = (n: number, spread = 0.25) => Math.max(1, Math.round(n * between(1 - spread, 1 + spread)));

  const customer = CUSTOMERS[0];
  const aliasOf = (typeCode: string) => ALIASES.find((a) => a.typeCode === typeCode && a.customerId === customer.id)!.aliasCode;

  const movements: Movement[] = [];
  const washRuns: WashRun[] = [];
  let seq = 0;
  const id = (p: string) => `${p}-${String(++seq).padStart(5, '0')}`;
  let inNo = 4100;
  let outNo = 7300;
  let sjkNo = 210;

  const stock = { ...OPENING };
  const rejectsSinceReport: Record<string, number> = {};

  for (const day of days(historyFrom, periodTo)) {
    const wd = weekday(day);
    if (wd === 0 || wd === 6) continue;

    // Receipt: dirty packaging from the customer, 2–4 types per truck.
    const types = Object.keys(DAILY_VOLUME).filter(() => rng() < 0.75);
    if (types.length === 0) types.push('KLT4315');
    const receiptNo = `SZL-BE-${++inNo}`;
    for (const t of types) {
      const qty = around(DAILY_VOLUME[t]);
      movements.push({ id: id('MOV'), customerId: customer.id, date: day, kind: 'receipt', typeCode: t, qty, docNo: receiptNo });
      stock[t] += qty;
      // Washed the same day; 0.5–2 % rejected.
      const rejected = Math.round(qty * between(0.005, 0.02));
      washRuns.push({ id: id('WASH'), customerId: customer.id, date: day, machine: rng() < 0.5 ? 'MP150-1' : 'MP150-2', typeCode: t, washedQty: qty, rejectedQty: rejected });
      if (rejected > 0) {
        movements.push({ id: id('MOV'), customerId: customer.id, date: day, kind: 'wash_reject', typeCode: t, qty: rejected });
        stock[t] -= rejected;
        rejectsSinceReport[t] = (rejectsSinceReport[t] ?? 0) + rejected;
      }
    }

    // Dispatch (JIT): clean packaging back to the customer.
    const dispatchNo = `SZL-KI-${++outNo}`;
    for (const t of Object.keys(DAILY_VOLUME)) {
      if (rng() < 0.3) continue;
      const qty = Math.min(around(DAILY_VOLUME[t]), stock[t] - Math.round(OPENING[t] * 0.3));
      if (qty <= 0) continue;
      movements.push({ id: id('MOV'), customerId: customer.id, date: day, kind: 'dispatch', typeCode: t, qty, docNo: dispatchNo });
      stock[t] -= qty;
    }

    // Weekly scrap report on Fridays covering rejects so far.
    if (wd === 5) {
      const sjk = `SJK-${++sjkNo}`;
      for (const [t, q] of Object.entries(rejectsSinceReport)) {
        if (q <= 0) continue;
        movements.push({ id: id('MOV'), customerId: customer.id, date: day, kind: 'scrap_report', typeCode: t, qty: q, docNo: sjk });
        rejectsSinceReport[t] = 0;
      }
    }
  }

  const injected: InjectedError[] = [];

  // Real loss: a stocktake correction on our side the customer never hears about.
  if (injectErrors) {
    movements.push({ id: id('MOV'), customerId: customer.id, date: '2026-11-18', kind: 'correction', typeCode: 'GBOX', qty: -14, docNo: 'LELTAR-1118' });
    injected.push({ class: 'real_loss', typeCode: 'GBOX', qty: 14 });
  }
  movements.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)));

  // ---- The customer's own view of the period ----
  const dirOf = { receipt: 'receipt', dispatch: 'dispatch', scrap_report: 'scrap' } as const;
  let details: StatementDetail[] = movements
    .filter((m) => m.date >= periodFrom && m.date <= periodTo && m.docNo && m.kind in dirOf)
    .map((m) => ({
      docNo: m.docNo!,
      date: m.date,
      direction: dirOf[m.kind as keyof typeof dirOf],
      customerCode: aliasOf(m.typeCode),
      qty: m.qty,
    }));

  if (injectErrors) {
    const pick = (pred: (d: StatementDetail) => boolean, label: string) => {
      const found = details.find(pred);
      if (!found) throw new Error(`Generator could not find a row for ${label}`);
      return found;
    };
    const typeOf = (code: string) => ALIASES.find((a) => a.aliasCode === code)!.typeCode;

    // cutoff_timing: the receipt of the last day is booked by the customer next month.
    const lastReceipt = details.filter((d) => d.direction === 'receipt' && d.date === periodTo);
    if (lastReceipt.length === 0) throw new Error('No receipt on the last day of the period');
    for (const r of lastReceipt) injected.push({ class: 'cutoff_timing', typeCode: typeOf(r.customerCode), qty: -r.qty, docNo: r.docNo });
    details = details.filter((d) => !lastReceipt.includes(d));

    // missing_delivery_note: one dispatch line mid-month is lost.
    const lost = pick((d) => d.direction === 'dispatch' && d.date === '2026-11-12', 'missing');
    injected.push({ class: 'missing_delivery_note', typeCode: typeOf(lost.customerCode), qty: lost.qty, docNo: lost.docNo });
    details = details.filter((d) => d !== lost);

    // duplicate_line: one receipt line is entered twice.
    const dup = pick((d) => d.direction === 'receipt' && d.date === '2026-11-05', 'duplicate');
    injected.push({ class: 'duplicate_line', typeCode: typeOf(dup.customerCode), qty: dup.qty, docNo: dup.docNo });
    details.push({ ...dup });

    // type_code_mismatch: a KLT6420 dispatch line booked as KLT4315.
    const swap = pick((d) => d.direction === 'dispatch' && d.date >= '2026-11-19' && typeOf(d.customerCode) === 'KLT6420', 'type mismatch');
    injected.push({ class: 'type_code_mismatch', typeCode: 'KLT6420', qty: swap.qty, docNo: swap.docNo });
    injected.push({ class: 'type_code_mismatch', typeCode: 'KLT4315', qty: -swap.qty, docNo: swap.docNo });
    swap.customerCode = aliasOf('KLT4315');

    // scrap_unbooked: one weekly scrap report never reached the customer's books.
    const sjkRows = details.filter((d) => d.direction === 'scrap' && d.date === '2026-11-13');
    if (sjkRows.length === 0) throw new Error('No scrap report on 2026-11-13');
    for (const r of sjkRows) injected.push({ class: 'scrap_unbooked', typeCode: typeOf(r.customerCode), qty: r.qty, docNo: r.docNo });
    details = details.filter((d) => !sjkRows.includes(d));
  }

  // Natural difference: wash rejects not yet reported at period end.
  for (const [t, q] of Object.entries(pendingWashRejects(movements, periodTo))) {
    if (q > 0) injected.push({ class: 'wash_reject_pending', typeCode: t, qty: q });
  }

  // Customer opening = our opening + rejects they have not heard of yet.
  const dayBefore = iso(new Date(Date.parse(`${periodFrom}T00:00:00Z`) - 864e5));
  const ourOpening = ledgerAt(OPENING, movements, dayBefore);
  const pendingAtStart = pendingWashRejects(movements, dayBefore);

  const summary: StatementSummaryLine[] = Object.keys(DAILY_VOLUME).map((t) => {
    const code = aliasOf(t);
    const rows = details.filter((d) => d.customerCode === code);
    const sum = (dir: string) => rows.filter((r) => r.direction === dir).reduce((a, r) => a + r.qty, 0);
    const opening = ourOpening[t] + (pendingAtStart[t] ?? 0);
    const received = sum('receipt');
    const returned = sum('dispatch');
    const scrapped = sum('scrap');
    return { customerCode: code, opening, received, returned, scrapped, closing: opening + received - returned - scrapped };
  });

  details.sort((a, b) => (a.date === b.date ? a.docNo.localeCompare(b.docNo) : a.date.localeCompare(b.date)));

  // sanity: the direction signs used above must match the engine's
  void DIRECTION_SIGN;

  return {
    customerId: customer.id,
    historyFrom,
    periodFrom,
    periodTo,
    opening: OPENING,
    movements,
    washRuns,
    statement: { customerId: customer.id, periodFrom, periodTo, summary, details },
    injected,
  };
}
