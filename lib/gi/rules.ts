// GALAMBOS INTELLIGENCE – Module D: deterministic anomaly rules.
// Pure function over the normalized tables. No AI here: every amount is computed by code in integer cents.
// Each anomaly carries its evidence (source rows), its money exposure in EUR and a priority.

export const RULE_VERSION = 'gi-rules-1.1';

type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

export type Severity = 'high' | 'medium' | 'low';
export interface Evidence {
  source_table: string;
  source_id: string;
  field?: string;
  note?: string;
}
export interface Anomaly {
  type: string;
  ref_table: string; // what the anomaly is "about" (for matching and UI links)
  ref_id: string;
  severity: Severity;
  title: string;
  expected_value: number | null; // in `currency`
  actual_value: number | null;
  difference: number | null;
  currency: string | null;
  exposure_eur: number; // money at stake, EUR
  confidence: number; // 0..1
  priority: number; // exposure_eur * confidence (+ floor for non-money risks)
  explanation: string; // deterministic, human-readable
  recommended_action: string;
  order_id: string | null;
  counterparty_id: string | null;
  evidence: Evidence[];
  /** Money the company owes back (its own double-issued invoice), not money it can recover. */
  liability?: boolean;
}
/** A row a rule could not check, with the reason. "No anomaly" must never hide "could not verify". */
export interface Unchecked {
  ref_table: string;
  ref_id: string;
  reason: 'no_customer_tariff' | 'no_subcontractor_tariff' | 'no_fx_rate';
  detail: string;
}
export interface Insight {
  type: string;
  title: string;
  detail: string;
  exposure_eur: number;
  refs: string[];
}
export interface RuleOptions {
  asOf: string; // the analysis date (YYYY-MM-DD)
}
export interface RuleResult {
  rule_version: string;
  anomalies: Anomaly[];
  insights: Insight[];
  unchecked: Unchecked[];
}
class FxMissing extends Error {
  constructor(public day: string) { super(`no FX rate around ${day}`); }
}

// ---------- helpers ----------
const c = (v: unknown) => Math.round(Number(v) * 100); // decimal string → cents
const m = (cents: number) => Math.round(cents) / 100;
const dayAdd = (iso: string, n: number) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / 86400000);
const minutes = (a: unknown, b: unknown) => Math.max(0, Math.round((Date.parse(String(b)) - Date.parse(String(a))) / 60000));
const fmt = (cents: number, cur: string) =>
  `${(cents / 100).toLocaleString('hu-HU', { minimumFractionDigits: cur === 'HUF' ? 0 : 2, maximumFractionDigits: cur === 'HUF' ? 0 : 2 })} ${cur === 'HUF' ? 'Ft' : '€'}`;
const groupBy = <T>(xs: T[], k: (x: T) => string) => {
  const g = new Map<string, T[]>();
  for (const x of xs) {
    const key = k(x);
    const arr = g.get(key);
    if (arr) arr.push(x);
    else g.set(key, [x]);
  }
  return g;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

function severityOf(exposureEur: number): Severity {
  if (exposureEur >= 300) return 'high';
  if (exposureEur >= 75) return 'medium';
  return 'low';
}

export function runRules(T: Tables, opts: RuleOptions): RuleResult {
  const { asOf } = opts;
  const out: Anomaly[] = [];
  const insights: Insight[] = [];
  const uncheckedByKey = new Map<string, Unchecked>();
  const skip = (ref_table: string, ref_id: string, reason: Unchecked['reason'], detail: string) => {
    const k = `${reason}|${ref_table}|${ref_id}`;
    if (!uncheckedByKey.has(k)) uncheckedByKey.set(k, { ref_table, ref_id, reason, detail });
  };
  /** A missing FX rate stops the check of that one row, not the whole analysis. */
  const fxSkip = (e: unknown, ref_table: string, ref_id: string) => {
    if (!(e instanceof FxMissing)) throw e;
    skip(ref_table, ref_id, 'no_fx_rate', `Nincs HUF/EUR árfolyam ${e.day} körül (10 napon belül).`);
  };

  // ---- indexes ----
  const fx = new Map(T.fx_rates.map((r) => [String(r.day), Number(r.huf_per_eur)]));
  const fxOn = (d: string) => {
    for (let i = 0; i < 10; i++) {
      const v = fx.get(dayAdd(d, -i));
      if (v) return v;
    }
    throw new FxMissing(d);
  };
  const eurC = (cents: number, cur: string, d: string) => (cur === 'EUR' ? cents : Math.round(cents / fxOn(d)));
  const tariff = new Map(T.tariffs.map((t) => [String(t.party_id), t]));
  const orders = T.transport_orders;
  const orderById = new Map(orders.map((o) => [String(o.id), o]));
  const eventsByOrder = groupBy(T.shipment_events, (e) => String(e.order_id));
  const ev = (orderId: string, kind: string) => eventsByOrder.get(orderId)?.find((e) => e.kind === kind);
  const docsByOrder = groupBy(T.documents, (d) => String(d.order_id));
  const invById = new Map(T.invoices.map((i) => [String(i.id), i]));
  // Order references on invoices are typed by hand: "ord-2026-00045", "ORD 2026/00045". Match them on letters+digits only.
  const canon = (v: unknown) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const byCanon = new Map(orders.map((o) => [canon(o.id), String(o.id)]));
  const repaired: { line: string; raw: string; order: string }[] = [];
  const orderOf = (l: Row) => {
    const raw = String(l.order_id);
    if (orderById.has(raw)) return raw;
    const hit = byCanon.get(canon(raw));
    if (hit) repaired.push({ line: String(l.id), raw, order: hit });
    return hit ?? raw;
  };
  const linesByOrder = groupBy(T.invoice_lines.filter((l) => l.order_id), orderOf);
  const linesByInvoice = groupBy(T.invoice_lines, (l) => String(l.invoice_id));
  const dupInvoices = new Set<string>(); // filled by R7 before any billing rule runs
  // Credit notes (sztornó, jóváíró): marked by the export, or simply negative. A credit note that names the invoice it
  // corrects and cancels it in full takes that invoice out of billing together with itself; a partial one stays in,
  // and its negative lines net against the orders they name.
  const isCredit = (i: Row) => i.document_type === 'credit_note' || c(i.net_total) < 0;
  const cancelled = new Set<string>();
  const cancelledPairs: [Row, Row][] = [];
  {
    const byNo = groupBy(T.invoices.filter((i) => !isCredit(i)), (i) => `${i.direction}|${i.counterparty_id}|${canon(i.invoice_no)}`);
    for (const cr of T.invoices.filter((i) => isCredit(i) && i.corrects_invoice_no)) {
      const orig = (byNo.get(`${cr.direction}|${cr.counterparty_id}|${canon(cr.corrects_invoice_no)}`) ?? []).find((o) => !cancelled.has(String(o.id)));
      if (orig && orig.currency === cr.currency && Math.abs(c(orig.net_total) + c(cr.net_total)) <= 100) {
        cancelled.add(String(orig.id)); cancelled.add(String(cr.id));
        cancelledPairs.push([orig, cr]);
      }
    }
  }
  const billable = (l: Row) => !dupInvoices.has(String(l.invoice_id)) && !cancelled.has(String(l.invoice_id));
  const outLines = (orderId: string) => (linesByOrder.get(orderId) ?? []).filter((l) => invById.get(String(l.invoice_id))?.direction === 'outbound' && billable(l));
  const inLines = (orderId: string) => (linesByOrder.get(orderId) ?? []).filter((l) => invById.get(String(l.invoice_id))?.direction === 'inbound' && billable(l));
  /** Converts cents between EUR and HUF at the day's rate (an invoice may come in another currency than agreed). */
  const convC = (cents: number, from: string, to: string, d: string) => (from === to ? cents : to === 'EUR' ? Math.round(cents / fxOn(d)) : Math.round(cents * fxOn(d)));
  const tolC = (t: Row, amountC: number) => Math.max(c(t.amount_tolerance_abs), Math.round((amountC * Number(t.amount_tolerance_pct)) / 100));

  const push = (a: Omit<Anomaly, 'severity' | 'priority'> & { severity?: Severity; priorityFloor?: number }) => {
    const { priorityFloor = 0, severity, ...rest } = a;
    out.push({ ...rest, severity: severity ?? severityOf(rest.exposure_eur), priority: Math.round(Math.max(rest.exposure_eur * rest.confidence, priorityFloor) * 100) / 100 });
  };

  // Waiting time per order, from GPS/telematics events
  const waits = new Map<string, { pickup: number; delivery: number; fromPod?: Row }>();
  for (const o of orders) {
    const id = String(o.id);
    const ap = ev(id, 'arrival_pickup'), ls = ev(id, 'loading_start'), ad = ev(id, 'arrival_delivery'), us = ev(id, 'unloading_start');
    const pickup = ap && ls ? minutes(ap.ts, ls.ts) : 0;
    if (ad && us) waits.set(id, { pickup, delivery: minutes(ad.ts, us.ts) });
    else {
      // GPS gap: the driver's note on the signed POD is the only proof of the waiting time
      const pod = (docsByOrder.get(id) ?? []).find((d) => d.kind === 'POD' && /(\d{2,4})\s*perc/i.test(String(d.remarks ?? '')));
      if (pod) waits.set(id, { pickup, delivery: Number(String(pod.remarks).match(/(\d{2,4})\s*perc/i)![1]), fromPod: pod });
    }
  }
  const waitChargeC = (waitMin: number, t: Row) => {
    const billable = Math.max(0, waitMin - Number(t.free_wait_min));
    const inc = Number(t.billing_increment_min);
    const hours = (Math.ceil(billable / inc) * inc) / 60;
    return { hours, cents: Math.round(hours * c(t.wait_rate_per_hour)) };
  };
  const deliveredOn = (orderId: string) => {
    const d = ev(orderId, 'delivered');
    return d ? String(d.ts).slice(0, 10) : null;
  };

  // ---------- R7: duplicate invoices (runs first, the billing rules ignore what it finds) ----------
  // A later invoice is a duplicate when every order line on it was already billed to the same partner, with the
  // same kind and (nearly) the same amount: re-sent with a new number, re-keyed with a cent of difference, or folded
  // into a collective invoice. A top-up or a correction invoice has a different amount, so it is not a duplicate.
  {
    const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(100, Math.round(Math.abs(b) * 0.01));
    const parties = groupBy(T.invoices.filter((i) => i.counterparty_type !== 'supplier'), (i) => `${i.direction}|${i.counterparty_id}`);
    for (const invs of parties.values()) {
      const sorted = [...invs].sort((a, b) => String(a.issue_date).localeCompare(String(b.issue_date)) || String(a.id).localeCompare(String(b.id)));
      const seen = new Map<string, { inv: Row; amountC: number }[]>(); // "order|kind" → earlier lines
      const seenNo = new Map<string, Row>();
      for (const inv of sorted) { try {
        const id = String(inv.id);
        if (cancelled.has(id) || isCredit(inv)) continue; // a cancelled invoice is not an original, a credit note not a copy
        const ls = (linesByInvoice.get(id) ?? []).filter((l) => l.order_id);
        const matches = ls.map((l) => (seen.get(`${orderOf(l)}|${l.kind}`) ?? []).find((x) => x.inv.currency === inv.currency && near(c(l.amount), x.amountC)));
        const sameNo = seenNo.get(String(inv.invoice_no));
        const isDup = (ls.length > 0 && matches.every(Boolean)) || !!sameNo;
        if (!isDup) {
          for (const l of ls) {
            const k = `${orderOf(l)}|${l.kind}`;
            seen.set(k, [...(seen.get(k) ?? []), { inv, amountC: c(l.amount) }]);
          }
          seenNo.set(String(inv.invoice_no), inv);
          continue;
        }
        dupInvoices.add(id);
        const firsts = [...new Set((sameNo ? [sameNo] : matches.map((x) => x!.inv)).map((x) => x))];
        const cur = String(inv.currency);
        const totalC = c(inv.net_total);
        const orderIds = [...new Set(ls.map(orderOf))];
        const outbound = inv.direction === 'outbound';
        const how = sameNo
          ? `A ${inv.invoice_no} számlaszám kétszer szerepel (${sameNo.issue_date} és ${inv.issue_date}).`
          : firsts.length > 1
            ? `A ${inv.invoice_no} gyűjtőszámla ${orderIds.length} fuvart számláz (${orderIds.join(', ')}), amelyeket ${firsts.map((f) => f.invoice_no).join(', ')} már egyenként kiszámlázott.`
            : `A ${inv.invoice_no} számla ugyanazt a fuvart (${orderIds.join(', ')}) ugyanannyiért számlázza${matches.some((x, i) => x!.amountC !== c(ls[i].amount)) ? ' (legfeljebb 1% eltéréssel, ami kézi újragépelésre utal)' : ''}, mint a korábbi ${firsts[0].invoice_no}, új számlaszámmal.`;
        push({
          type: 'duplicate_invoice', ref_table: 'invoices', ref_id: id,
          title: outbound ? `Saját vevői számla kétszer kiállítva: ${inv.invoice_no}` : `Duplikált alvállalkozói számla: ${inv.invoice_no} (${inv.counterparty_id})`,
          expected_value: m(totalC), actual_value: m(totalC * 2), difference: m(totalC), currency: cur,
          exposure_eur: m(eurC(totalC, cur, String(inv.issue_date))), confidence: sameNo ? 0.97 : firsts.length > 1 ? 0.8 : 0.85,
          explanation: how + (outbound ? ' A vevő kétszer kapta meg ugyanazt a tételt: reklamáció és bizalomvesztés lesz belőle.' : ''),
          recommended_action: outbound ? 'Sztornó számla a vevőnek, mielőtt észreveszi; a kétszeri kiállítás okát a számlázásban megkeresni.' : 'Kifizetés leállítása, a partnertől sztornó kérése.',
          order_id: orderIds[0] ?? null, counterparty_id: String(inv.counterparty_id), ...(outbound ? { liability: true } : {}),
          evidence: [...firsts.map((f) => ({ source_table: 'invoices', source_id: String(f.id), note: 'korábbi számla' })), { source_table: 'invoices', source_id: id, note: 'ismételt számla' }],
        });
      } catch (e) { fxSkip(e, 'invoices', String(inv.id)); } }
    }
  }

  // ---------- R1–R4: customer billing (revenue leakage) ----------
  for (const o of orders) { try {
    const id = String(o.id);
    const cur = String(o.customer_currency);
    const t = tariff.get(String(o.customer_id));
    const delivered = deliveredOn(id);
    if (!t) { skip('transport_orders', id, 'no_customer_tariff', `Nincs tarifa a(z) ${o.customer_id} ügyfélhez: a számlázás, a várakozási díj és a POD-határidő nem ellenőrizhető.`); continue; }
    if (!delivered) continue;
    const lines = outLines(id);
    const priceC = c(o.customer_price);

    // R1 order delivered but never invoiced
    if (lines.length === 0) {
      if (dayDiff(asOf, delivered) > Number(t.invoice_due_days)) {
        const exp = eurC(priceC, cur, delivered);
        push({
          type: 'order_not_invoiced', ref_table: 'transport_orders', ref_id: id,
          title: `Kiszállított, de ki nem számlázott fuvar: ${id}`,
          expected_value: m(priceC), actual_value: 0, difference: m(priceC), currency: cur,
          exposure_eur: m(exp), confidence: 0.95,
          explanation: `A fuvar ${delivered}-én lerakva (CMR megvan), de ${dayDiff(asOf, delivered)} nap után sincs rá kimenő számlasor. A szerződés szerinti díj ${fmt(priceC, cur)}.`,
          recommended_action: 'Számla kiállítása a megbízás és a CMR alapján.',
          order_id: id, counterparty_id: String(o.customer_id),
          evidence: [
            { source_table: 'transport_orders', source_id: id, field: 'customer_price' },
            ...(docsByOrder.get(id) ?? []).filter((d) => d.kind === 'CMR').map((d) => ({ source_table: 'documents', source_id: String(d.id), field: 'delivery_date' })),
          ],
        });
      }
      continue;
    }

    // R2 freight billed below the agreed price
    const freight = lines.filter((l) => l.kind === 'freight');
    const billedFreightC = freight.reduce((a, l) => a + c(l.amount), 0);
    if (priceC - billedFreightC > tolC(t, priceC)) {
      const diff = priceC - billedFreightC;
      push({
        type: 'customer_underbilled', ref_table: 'transport_orders', ref_id: id,
        title: `Alulszámlázott fuvardíj: ${id}`,
        expected_value: m(priceC), actual_value: m(billedFreightC), difference: m(diff), currency: cur,
        exposure_eur: m(eurC(diff, cur, delivered)), confidence: 0.9,
        explanation: `A megbízásban rögzített díj ${fmt(priceC, cur)}, a számlán ${fmt(billedFreightC, cur)} szerepel. A különbség ${fmt(diff, cur)}, ami a ${t.amount_tolerance_pct}% / ${fmt(c(t.amount_tolerance_abs), cur)} tolerancián kívül esik.`,
        recommended_action: 'Helyesbítő számla a különbözetről, és ellenőrizni, honnan jött a rossz ár.',
        order_id: id, counterparty_id: String(o.customer_id),
        evidence: [{ source_table: 'transport_orders', source_id: id, field: 'customer_price' }, ...freight.map((l) => ({ source_table: 'invoice_lines', source_id: String(l.id), field: 'amount' }))],
      });
    }

    // R3 waiting time not billed (telematics shows billable waiting)
    const w = waits.get(id);
    if (w) {
      const p = waitChargeC(w.pickup, t), d = waitChargeC(w.delivery, t);
      const expectedC = p.cents + d.cents;
      const billedWaitC = lines.filter((l) => l.kind === 'waiting').reduce((a, l) => a + c(l.amount), 0);
      if (expectedC > 0 && expectedC - billedWaitC > tolC(t, expectedC)) {
        const diff = expectedC - billedWaitC;
        const ad = ev(id, 'arrival_delivery'), us = ev(id, 'unloading_start');
        const proof = w.fromPod
          ? [{ source_table: 'documents', source_id: String(w.fromPod.id), field: 'remarks', note: 'GPS-kiesés: a POD megjegyzése a bizonyíték' }]
          : [ad && { source_table: 'shipment_events', source_id: String(ad.id), field: 'ts', note: 'érkezés lerakóhelyre' }, us && { source_table: 'shipment_events', source_id: String(us.id), field: 'ts', note: 'lerakás kezdete' }].filter(Boolean) as Evidence[];
        const ap = ev(id, 'arrival_pickup'), ls = ev(id, 'loading_start');
        if (w.pickup > Number(t.free_wait_min) && ap && ls) proof.push({ source_table: 'shipment_events', source_id: String(ls.id), field: 'ts', note: 'felrakás kezdete' });
        push({
          type: 'unbilled_waiting_time', ref_table: 'transport_orders', ref_id: id,
          title: `Ki nem számlázott várakozás: ${id}`,
          expected_value: m(expectedC), actual_value: m(billedWaitC), difference: m(diff), currency: cur,
          exposure_eur: m(eurC(diff, cur, delivered)),
          confidence: w.fromPod ? 0.75 : 0.9,
          explanation: `${w.fromPod ? 'A GPS-adat hiányzik, de az aláírt POD megjegyzése szerint' : 'A telematika szerint'} a jármű ${w.delivery} percet várt lerakásra${w.pickup > Number(t.free_wait_min) ? ` és ${w.pickup} percet felrakásra` : ''}. A szerződés ${t.free_wait_min} perc ingyenes várakozás után ${fmt(c(t.wait_rate_per_hour), cur)}/óra díjat enged meg ${t.billing_increment_min} perces egységekben, ez ${p.hours + d.hours} óra = ${fmt(expectedC, cur)}. A számlán ${fmt(billedWaitC, cur)} várakozás szerepel.`,
          recommended_action: 'Várakozási díj utólagos kiszámlázása; a POD megjegyzése és a GPS-napló a bizonyíték.',
          order_id: id, counterparty_id: String(o.customer_id),
          evidence: [
            ...proof,
            { source_table: 'tariffs', source_id: String(t.id), field: 'wait_rate_per_hour' },
            ...lines.map((l) => ({ source_table: 'invoice_lines', source_id: String(l.id), field: 'kind' })),
          ],
        });
      }
    }

    // R4 service date on the invoice does not match the CMR delivery date
    const cmr = (docsByOrder.get(id) ?? []).find((d) => d.kind === 'CMR');
    const invIds = [...new Set(lines.map((l) => String(l.invoice_id)))];
    for (const invId of invIds) {
      const inv = invById.get(invId)!;
      if (cmr?.delivery_date && Math.abs(dayDiff(String(inv.service_date), String(cmr.delivery_date))) > 2) {
        push({
          type: 'date_mismatch', ref_table: 'transport_orders', ref_id: id,
          title: `Teljesítési dátum eltér a CMR-től: ${id}`,
          expected_value: null, actual_value: null, difference: null, currency: null,
          exposure_eur: 0, confidence: 0.85, severity: 'low', priorityFloor: 20,
          explanation: `A ${inv.invoice_no} számla teljesítési dátuma ${inv.service_date}, a CMR szerinti lerakás ${cmr.delivery_date} (${Math.abs(dayDiff(String(inv.service_date), String(cmr.delivery_date)))} nap eltérés). ÁFA- és fizetési határidő-kockázat.`,
          recommended_action: 'Számla javítása a CMR szerinti teljesítési dátumra.',
          order_id: id, counterparty_id: String(o.customer_id),
          evidence: [{ source_table: 'invoices', source_id: invId, field: 'service_date' }, { source_table: 'documents', source_id: String(cmr.id), field: 'delivery_date' }],
        });
      }
    }
  } catch (e) { fxSkip(e, 'transport_orders', String(o.id)); } }

  // ---------- R5–R6: subcontractor invoices (cost leakage) ----------
  // All invoices of an order count (a "top-up" invoice is still money paid), except the ones R7 marked as duplicates.
  // An invoice in another currency than agreed is converted at the service-date rate before comparing.
  const overbilledBySub = new Map<string, { n: number; total: number; ratios: number[]; ids: string[] }>();
  for (const o of orders) { try {
    if (!o.subcontractor_id) continue;
    const id = String(o.id);
    const sub = String(o.subcontractor_id);
    const t = tariff.get(sub);
    const cur = String(o.subcontractor_currency);
    const delivered = deliveredOn(id) ?? String(o.planned_pickup);
    if (!t) { skip('transport_orders', id, 'no_subcontractor_tariff', `Nincs tarifa a(z) ${sub} alvállalkozóhoz: a számlája és a pótdíjai nem ellenőrizhetők.`); continue; }
    const agreedC = c(o.subcontractor_cost);
    const lines = inLines(id);
    if (!lines.length) continue;
    const inAgreed = (l: Row) => {
      const inv = invById.get(String(l.invoice_id))!;
      return convC(c(l.amount), String(inv.currency), cur, String(inv.service_date));
    };
    const invNos = [...new Set(lines.map((l) => String(invById.get(String(l.invoice_id))!.invoice_no)))];
    const foreign = lines.some((l) => invById.get(String(l.invoice_id))!.currency !== cur);

    // R5 freight above the agreed subcontractor price
    const freight = lines.filter((l) => l.kind === 'freight');
    const billedC = freight.reduce((a, l) => a + inAgreed(l), 0);
    const diff = billedC - agreedC;
    if (diff > tolC(t, agreedC)) {
      const exposure = m(eurC(diff, cur, delivered));
      const notes: string[] = [];
      if (invNos.length > 1) notes.push(`a díj ${invNos.length} számlán érkezett (${invNos.join(', ')})`);
      if (foreign) notes.push(`a számla más devizában érkezett, mint a megállapodás; ${cur}-ra átszámolva a teljesítés napi árfolyamán`);
      const odd = freight.filter((l) => !/fuvar|fracht|freight/i.test(String(l.description)));
      if (odd.length) notes.push(`fuvardíjként könyvelt, de nem fuvardíj megnevezésű tétel: ${odd.map((l) => `„${l.description}”`).join(', ')}`);
      push({
        type: 'subcontractor_overbilled', ref_table: 'transport_orders', ref_id: id,
        title: `Alvállalkozói túlszámlázás: ${id} (${sub})`,
        expected_value: m(agreedC), actual_value: m(billedC), difference: m(diff), currency: cur,
        exposure_eur: exposure, confidence: foreign ? 0.85 : 0.9,
        explanation: `A megbízásban rögzített alvállalkozói díj ${fmt(agreedC, cur)}, a kiszámlázott fuvardíj összesen ${fmt(billedC, cur)} (+${((diff / agreedC) * 100).toFixed(1)}%). ${notes.length ? notes.join('; ') + '. ' : ''}A tolerancia ${t.amount_tolerance_pct}% / ${fmt(c(t.amount_tolerance_abs), cur)}.`,
        recommended_action: invNos.length > 1 ? 'A pótszámla kifogásolása; a megállapodott díjon felüli részt ne fizessük ki.' : 'A különbözet visszatartása a kifizetésből, vagy jóváírás kérése.',
        order_id: id, counterparty_id: sub,
        evidence: [{ source_table: 'transport_orders', source_id: id, field: 'subcontractor_cost' }, ...freight.map((l) => ({ source_table: 'invoice_lines', source_id: String(l.id), field: 'amount', note: String(invById.get(String(l.invoice_id))!.invoice_no) }))],
      });
      const s2 = overbilledBySub.get(sub) ?? { n: 0, total: 0, ratios: [], ids: [] };
      s2.n++; s2.total += exposure; s2.ratios.push(diff / agreedC); s2.ids.push(id);
      overbilledBySub.set(sub, s2);
    }

    // R6 surcharges the contract does not allow, or above the cap (cap is on the sum of allowed surcharges)
    const allowed = (t.allowed_surcharges as string[] | null) ?? [];
    const capPct = Number(t.surcharge_cap_pct);
    const capC = Math.round((agreedC * capPct) / 100);
    const sur = lines.filter((x) => x.kind === 'fuel_surcharge' || x.kind === 'other_surcharge');
    for (const l of sur.filter((x) => !allowed.includes(String(x.kind)))) {
      const amtC = inAgreed(l);
      push({
        type: 'unauthorized_surcharge', ref_table: 'transport_orders', ref_id: id,
        title: `Nem szerződött pótdíj: ${l.description} – ${id} (${sub})`,
        expected_value: 0, actual_value: m(amtC), difference: m(amtC), currency: cur,
        exposure_eur: m(eurC(amtC, cur, delivered)), confidence: 0.9,
        explanation: `A ${invById.get(String(l.invoice_id))!.invoice_no} számlán „${l.description}” tétel szerepel ${fmt(amtC, cur)} összegben, de a ${sub} tarifája ilyen pótdíjat nem enged (engedélyezett: ${allowed.length ? allowed.join(', ') : 'semmi'}).`,
        recommended_action: 'A tétel kifogásolása, jóváírás kérése.',
        order_id: id, counterparty_id: sub,
        evidence: [{ source_table: 'invoice_lines', source_id: String(l.id), field: 'kind' }, { source_table: 'tariffs', source_id: String(t.id), field: 'allowed_surcharges' }],
      });
    }
    const okSur = sur.filter((x) => allowed.includes(String(x.kind)));
    const okC = okSur.reduce((a, l) => a + inAgreed(l), 0);
    if (okSur.length && okC > capC + tolC(t, 0)) {
      push({
        type: 'unauthorized_surcharge', ref_table: 'transport_orders', ref_id: id,
        title: `Pótdíj a szerződéses plafon fölött – ${id} (${sub})`,
        expected_value: m(capC), actual_value: m(okC), difference: m(okC - capC), currency: cur,
        exposure_eur: m(eurC(okC - capC, cur, delivered)), confidence: 0.9,
        explanation: `A pótdíj összesen ${fmt(okC, cur)} (${((okC / agreedC) * 100).toFixed(1)}%), a szerződéses plafon ${capPct}% = ${fmt(capC, cur)}.`,
        recommended_action: 'A plafon feletti részt kifogásolni.',
        order_id: id, counterparty_id: sub,
        evidence: [...okSur.map((l) => ({ source_table: 'invoice_lines', source_id: String(l.id), field: 'amount' })), { source_table: 'tariffs', source_id: String(t.id), field: 'surcharge_cap_pct' }],
      });
    }
  } catch (e) { fxSkip(e, 'transport_orders', String(o.id)); } }

  // Pattern insight: a subcontractor that overbills systematically (not counted as extra anomalies)
  const subOrderCount = groupBy(orders.filter((o) => o.subcontractor_id), (o) => String(o.subcontractor_id));
  for (const [sub, s2] of overbilledBySub) {
    const n = subOrderCount.get(sub)?.length ?? 0;
    if (s2.n >= 5 && s2.n / n >= 0.6) {
      const avg = (s2.ratios.reduce((a, b) => a + b, 0) / s2.ratios.length) * 100;
      insights.push({
        type: 'systematic_overbilling', title: `${sub} rendszeresen túlszámláz`,
        detail: `${n} fuvarából ${s2.n} számlája a megállapodott díj fölött van, átlagosan +${avg.toFixed(1)}%. Ez nem egyedi hiba, hanem minta: tárgyalni kell a partnerrel.`,
        exposure_eur: Math.round(s2.total * 100) / 100, refs: s2.ids,
      });
    }
  }
  if (repaired.length) {
    insights.push({
      type: 'order_reference_repaired', title: `${repaired.length} számlasoron eltérő írásmódú fuvarszám`,
      detail: `Például „${repaired[0].raw}” → ${repaired[0].order}. Az agent betű- és számjegyegyezés alapján párosította őket, ezért nem jelennek meg ki nem számlázott fuvarként. Érdemes a számlázóban javítani.`,
      exposure_eur: 0, refs: [...new Set(repaired.map((x) => x.order))],
    });
  }

  // ---------- R8: negative margin ----------
  for (const o of orders) { try {
    if (!o.subcontractor_id) continue;
    const id = String(o.id);
    const d = String(o.planned_pickup);
    const revC = eurC(c(o.customer_price), String(o.customer_currency), d);
    const costC = eurC(c(o.subcontractor_cost), String(o.subcontractor_currency), d);
    if (costC > revC) {
      push({
        type: 'negative_margin', ref_table: 'transport_orders', ref_id: id,
        title: `Negatív fedezetű fuvar: ${id}`,
        expected_value: m(revC), actual_value: m(costC), difference: m(costC - revC), currency: 'EUR',
        exposure_eur: m(costC - revC), confidence: 0.95, priorityFloor: 50,
        explanation: `A vevői ár ${fmt(revC, 'EUR')}, az alvállalkozói díj ${fmt(costC, 'EUR')} (euróban, a ${d}-i árfolyamon). A fuvar ${fmt(costC - revC, 'EUR')} veszteséget termel, még a saját költségek előtt.`,
        recommended_action: 'Árazás felülvizsgálata a viszonylatra; vevői ár vagy alvállalkozó cseréje.',
        order_id: id, counterparty_id: String(o.customer_id),
        evidence: [{ source_table: 'transport_orders', source_id: id, field: 'customer_price' }, { source_table: 'transport_orders', source_id: id, field: 'subcontractor_cost' }],
      });
    }
  } catch (e) { fxSkip(e, 'transport_orders', String(o.id)); } }

  // ---------- R9: missing proof of delivery ----------
  for (const o of orders) { try {
    const id = String(o.id);
    const delivered = deliveredOn(id);
    const t = tariff.get(String(o.customer_id));
    if (!delivered || !t) continue;
    if (dayDiff(asOf, delivered) <= Number(t.pod_due_days)) continue;
    if ((docsByOrder.get(id) ?? []).some((d) => d.kind === 'POD' && d.signed)) continue;
    const priceC = c(o.customer_price);
    push({
      type: 'missing_pod', ref_table: 'transport_orders', ref_id: id,
      title: `Hiányzó aláírt POD: ${id}`,
      expected_value: null, actual_value: null, difference: null, currency: String(o.customer_currency),
      exposure_eur: m(eurC(priceC, String(o.customer_currency), delivered)), confidence: 0.35,
      explanation: `A lerakás ${delivered}-én volt, ${dayDiff(asOf, delivered)} nap telt el, de aláírt átvételi igazolás (POD) nem érkezett be (határidő: ${t.pod_due_days} nap). POD nélkül a ${fmt(priceC, String(o.customer_currency))} díj vitatható.`,
      recommended_action: 'POD bekérése a sofőrtől / alvállalkozótól.',
      order_id: id, counterparty_id: String(o.customer_id),
      evidence: [{ source_table: 'shipment_events', source_id: String(ev(id, 'delivered')!.id), field: 'ts' }],
    });
  } catch (e) { fxSkip(e, 'transport_orders', String(o.id)); } }

  // ---------- R10: returnable packaging not returned ----------
  const returnedQty = new Map<string, number>();
  for (const w of T.warehouse_movements) if (w.kind === 'packaging_return' && w.ref_movement_id) returnedQty.set(String(w.ref_movement_id), (returnedQty.get(String(w.ref_movement_id)) ?? 0) + Number(w.qty));
  const PACK_VALUE_EUR: Record<string, number> = { 'EUR raklap': 12, Gitterbox: 95, 'KLT 4315': 9, 'GLT 1208': 60 };
  for (const w of T.warehouse_movements) {
    if (w.kind !== 'packaging_out' || !w.expected_return) continue;
    const back = returnedQty.get(String(w.id)) ?? 0;
    const missing = Number(w.qty) - back;
    if (String(w.expected_return) >= asOf || missing <= 0) continue;
    const value = (PACK_VALUE_EUR[String(w.item)] ?? 10) * missing;
    const returns = T.warehouse_movements.filter((x) => x.kind === 'packaging_return' && x.ref_movement_id === w.id);
    push({
      type: 'missing_packaging_return', ref_table: 'warehouse_movements', ref_id: String(w.id),
      title: back ? `Csak részben jött vissza: ${missing} db ${w.item} hiányzik (${w.customer_id})` : `Nem érkezett vissza: ${w.qty} db ${w.item} (${w.customer_id})`,
      expected_value: Number(w.qty), actual_value: back, difference: missing, currency: null,
      exposure_eur: value, confidence: 0.25, // asset value is an estimate and the boxes may still come back
      explanation: `${String(w.ts).slice(0, 10)}-én ${w.qty} db ${w.item} ment ki a ${w.customer_id} ügyfélhez, ${w.expected_return}-ig vissza kellett volna érkeznie. ${back ? `Csak ${back} db érkezett vissza.` : 'Visszavételezés nincs.'} A hiányzó ${missing} db becsült értéke ${fmt(value * 100, 'EUR')} (darabár × mennyiség).`,
      recommended_action: 'Visszaszállítás vagy kiszámlázás egyeztetése az ügyféllel.',
      order_id: null, counterparty_id: String(w.customer_id),
      evidence: [{ source_table: 'warehouse_movements', source_id: String(w.id), field: 'qty' }, ...returns.map((x) => ({ source_table: 'warehouse_movements', source_id: String(x.id), field: 'qty', note: 'visszaérkezett' }))],
    });
  }

  // ---------- R11: repeated delay at a site (operational pattern) ----------
  const byDest = groupBy(orders.filter((o) => waits.has(String(o.id))), (o) => String(o.destination_id));
  for (const [locId, os] of byDest) {
    if (os.length < 8) continue;
    const ws = os.map((o) => waits.get(String(o.id))!.delivery);
    const long = ws.filter((x) => x > 120).length;
    if (long / ws.length < 0.4) continue;
    const loc = T.locations.find((l) => l.id === locId);
    const avgOver = ws.filter((x) => x > 120).reduce((a, x) => a + x - 120, 0) / Math.max(1, long);
    // money: driver/truck idle time ~ 40 €/hour beyond the free window
    const idle = Math.round(((long * avgOver) / 60) * 40 * 100) / 100;
    push({
      type: 'repeated_delay', ref_table: 'locations', ref_id: locId,
      title: `Ismétlődő lerakási késés: ${loc?.name ?? locId}`,
      expected_value: 120, actual_value: Math.round(median(ws)), difference: null, currency: null,
      exposure_eur: idle, confidence: 0.8, priorityFloor: 100,
      explanation: `${os.length} lerakásból ${long} esetben (${Math.round((long / ws.length) * 100)}%) 120 percnél tovább állt a jármű; a medián várakozás ${Math.round(median(ws))} perc. Ez nem véletlen: a telephely rendszeresen feltartja a járműveket. Becsült állásidő-költség ~40 €/óra alapon.`,
      recommended_action: 'Idősávos rakodás egyeztetése az ügyféllel, vagy várakozási díj következetes kiszámlázása.',
      order_id: null, counterparty_id: String(loc?.customer_id ?? ''),
      evidence: os.slice(0, 6).map((o) => ({ source_table: 'transport_orders', source_id: String(o.id), note: `${waits.get(String(o.id))!.delivery} perc` })),
    });
  }

  // ---------- R12: unusual cost increase (fuel price per litre by month) ----------
  const fuel = T.cost_items.filter((x) => x.category === 'fuel' && Number(x.liters) > 0);
  const byMonth = groupBy(fuel, (x) => String(x.day).slice(0, 7));
  const perL = [...byMonth].map(([mon, xs]) => ({ mon, eur: xs.reduce((a, x) => a + Number(x.amount), 0), l: xs.reduce((a, x) => a + Number(x.liters), 0) })).map((r) => ({ ...r, p: r.eur / r.l }));
  const base = median(perL.map((r) => r.p));
  for (const r of perL) {
    if (r.p <= base * 1.1) continue;
    const extra = Math.round((r.p - base) * r.l * 100) / 100;
    push({
      type: 'cost_increase', ref_table: 'cost_items', ref_id: r.mon,
      title: `Szokatlan üzemanyagköltség: ${r.mon}`,
      expected_value: Math.round(base * 1000) / 1000, actual_value: Math.round(r.p * 1000) / 1000, difference: Math.round((r.p - base) * 1000) / 1000, currency: 'EUR',
      exposure_eur: extra, confidence: 0.9,
      explanation: `${r.mon}-ben az átlagos üzemanyagár ${r.p.toFixed(3)} €/l, a többi hónap mediánja ${base.toFixed(3)} €/l (+${(((r.p - base) / base) * 100).toFixed(1)}%). ${Math.round(r.l).toLocaleString('hu-HU')} literen ez ~${fmt(Math.round(extra * 100), 'EUR')} többletköltség.`,
      recommended_action: 'Üzemanyag-pótdíj érvényesítése a vevők felé, ahol a szerződés engedi; kártyás tankolások ellenőrzése.',
      order_id: null, counterparty_id: 'SUP-FUEL',
      evidence: byMonth.get(r.mon)!.slice(0, 5).map((x) => ({ source_table: 'cost_items', source_id: String(x.id), field: 'amount' })),
    });
  }

  out.sort((a, b) => b.priority - a.priority || a.ref_id.localeCompare(b.ref_id));
  if (cancelledPairs.length) insights.push({
    type: 'cancelled_invoices',
    title: `${cancelledPairs.length} számla sztornózva, a számlaellenőrzésből kivéve`,
    detail: `Ezeket egy teljes összegű jóváíró vagy sztornó számla semlegesíti, ezért se duplikátumként, se kiszámlázott tételként nem számítanak: ${cancelledPairs.slice(0, 5).map(([o, cr]) => `${o.invoice_no} ← ${cr.invoice_no}`).join(', ')}${cancelledPairs.length > 5 ? ', …' : ''}.`,
    exposure_eur: 0,
    refs: cancelledPairs.map(([o]) => String(o.id)),
  });
  const unchecked = [...uncheckedByKey.values()].sort((a, b) => a.reason.localeCompare(b.reason) || a.ref_id.localeCompare(b.ref_id));
  return { rule_version: RULE_VERSION, anomalies: out, insights, unchecked };
}
