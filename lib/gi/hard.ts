// HARD TEST – adversarial cases from real freight-forwarding practice, layered on top of the base dataset.
// The cases were chosen from how money actually leaks (or looks like it leaks) at a carrier, not from what
// the rules already check. Each case is either a real anomaly (goes into the answer key) or a TRAP: a legit
// situation that looks suspicious and must NOT be flagged.
import seedrandom from 'seedrandom';
import { AS_OF, generateGi, type GiDataset, type GroundTruth } from './generator';

type Row = Record<string, unknown>;
export interface HardCase {
  code: string; // H01…
  category: string; // human label
  kind: 'anomaly' | 'trap';
  type: string | null; // expected anomaly type (null for traps)
  alsoAccept?: string[]; // other types that still count as "caught" (reported separately)
  ref_id: string; // what the answer key points at
  note: string;
}
export interface HardDataset {
  base: GiDataset;
  tables: Record<string, Row[]>;
  groundTruth: GroundTruth[]; // base + hard anomalies
  cases: HardCase[];
}

/** `masterChanges: false` leaves contract terms (tariffs) untouched – for packs uploaded as plain exports, where the
 *  contracts come from the system's master data and not from the files. */
export function hardDataset(seed = 'hard-test-1', opts: { masterChanges?: boolean } = {}): HardDataset {
  const { masterChanges = true } = opts;
  const base = generateGi();
  const T: Record<string, Row[]> = JSON.parse(JSON.stringify(base.tables));
  const r = seedrandom(seed);
  const pickN = <X>(xs: X[], n: number) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n);
  };
  const c = (v: unknown) => Math.round(Number(v) * 100);
  const m = (cents: number) => (Math.round(cents) / 100).toFixed(2);
  const day = (iso: string, add: number) => {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + add);
    const s = d.toISOString().slice(0, 10);
    return s > AS_OF ? AS_OF : s;
  };
  const fx = new Map(T.fx_rates.map((x) => [String(x.day), Number(x.huf_per_eur)]));

  // Only touch orders that carry no base anomaly and no base look-alike, so every case is isolated.
  const busy = new Set<string>([...base.groundTruth.map((g) => g.ref_id), ...base.noise.map((n) => n.ref_id)]);
  for (const inv of T.invoices) if (busy.has(String(inv.id))) for (const l of T.invoice_lines) if (l.invoice_id === inv.id && l.order_id) busy.add(String(l.order_id));
  const used = new Set<string>();
  const invById = new Map(T.invoices.map((i) => [String(i.id), i]));
  const linesOf = (invId: string) => T.invoice_lines.filter((l) => l.invoice_id === invId);
  const invOf = (orderId: string, dir: 'inbound' | 'outbound') => {
    const ids = [...new Set(T.invoice_lines.filter((l) => l.order_id === orderId).map((l) => String(l.invoice_id)))];
    return ids.map((id) => invById.get(id)!).filter((i) => i.direction === dir);
  };
  const ev = (orderId: string, kind: string) => T.shipment_events.find((e) => e.order_id === orderId && e.kind === kind)!;
  const clean = (pred: (o: Row) => boolean = () => true) =>
    T.transport_orders.filter((o) => !busy.has(String(o.id)) && !used.has(String(o.id)) && o.subcontractor_id !== 'S07' && String(o.planned_pickup) <= '2026-11-10' && pred(o));
  const take = (n: number, pred?: (o: Row) => boolean) => {
    const out = pickN(clean(pred), n);
    if (out.length < n) throw new Error('hard: not enough clean orders');
    for (const o of out) used.add(String(o.id));
    return out;
  };
  const tariff = (party: unknown) => T.tariffs.find((t) => t.party_id === party)!;
  let invSeq = 0, lineSeq = 0;
  const addInvoice = (head: Row, lines: Row[]) => {
    const id = `INV-H${String(++invSeq).padStart(3, '0')}`;
    let total = 0;
    lines.forEach((l, k) => { T.invoice_lines.push({ ...l, id: `IL-H${String(++lineSeq).padStart(4, '0')}`, invoice_id: id, line_no: k + 1 }); total += c(l.amount); });
    const inv = { ...head, id, net_total: m(total) };
    T.invoices.push(inv);
    invById.set(id, inv);
    return id;
  };
  const retotal = (invId: string) => { invById.get(invId)!.net_total = m(linesOf(invId).reduce((s, l) => s + c(l.amount), 0)); };
  const shiftAfter = (orderId: string, fromKind: string, minutes: number) => {
    const order = ['arrival_pickup', 'loading_start', 'loading_end', 'departure_pickup', 'arrival_delivery', 'unloading_start', 'unloading_end', 'delivered'];
    for (const k of order.slice(order.indexOf(fromKind))) { const e = ev(orderId, k); e.ts = new Date(Date.parse(String(e.ts)) + minutes * 60000).toISOString(); }
  };
  const sameDayAfterShift = (orderId: string, minutes: number) => {
    const d = String(ev(orderId, 'delivered').ts);
    return new Date(Date.parse(d) + minutes * 60000).toISOString().slice(0, 10) === d.slice(0, 10);
  };
  const cases: HardCase[] = [];
  const gt: GroundTruth[] = [...base.groundTruth];
  const add = (k: Omit<HardCase, 'code'>) => {
    const code = `H${String(cases.length + 1).padStart(2, '0')}`;
    cases.push({ code, ...k });
    if (k.kind === 'anomaly' && k.type) gt.push({ type: k.type, ref_table: k.type === 'duplicate_invoice' ? 'invoices' : k.type === 'missing_packaging_return' ? 'warehouse_movements' : 'transport_orders', ref_id: k.ref_id, expected: null, actual: null, note: `${code} ${k.note}` });
  };
  const subEUR = (o: Row) => o.subcontractor_currency === 'EUR';

  // 1. Duplicate invoice re-sent with a new number, a later date and a 1-cent difference (manual re-keying)
  for (const o of take(3, subEUR)) {
    const first = invOf(String(o.id), 'inbound')[0];
    const lines = linesOf(String(first.id)).map((l, i) => ({ ...l, amount: i === 0 ? m(c(l.amount) + 1) : l.amount, unit_price: i === 0 ? m(c(l.amount) + 1) : l.unit_price }));
    const id = addInvoice({ ...first, invoice_no: `${o.subcontractor_id}-2026-9${String(invSeq + 1).padStart(3, '0')}`, issue_date: day(String(first.issue_date), 9) }, lines);
    add({ category: 'Duplikált számla, kézi újragépelés (1 cent eltérés, új szám)', kind: 'anomaly', type: 'duplicate_invoice', ref_id: id, note: `${o.id} kétszer számlázva` });
  }
  // 2. Collective invoice that re-bills two orders already invoiced one by one
  {
    const pairs = clean((o) => subEUR(o));
    const bySub = new Map<string, Row[]>();
    for (const o of pairs) bySub.set(String(o.subcontractor_id), [...(bySub.get(String(o.subcontractor_id)) ?? []), o]);
    const groups = pickN([...bySub.values()].filter((g) => g.length >= 2), 2);
    for (const g of groups) {
      const [a, b] = g;
      used.add(String(a.id)); used.add(String(b.id));
      const la = linesOf(String(invOf(String(a.id), 'inbound')[0].id)).filter((l) => l.kind === 'freight');
      const lb = linesOf(String(invOf(String(b.id), 'inbound')[0].id)).filter((l) => l.kind === 'freight');
      const head = invOf(String(a.id), 'inbound')[0];
      const later = [String(head.issue_date), String(invOf(String(b.id), 'inbound')[0].issue_date)].sort()[1]; // re-bills orders that are ALREADY invoiced
      const id = addInvoice({ ...head, invoice_no: `${a.subcontractor_id}-GY-${invSeq + 1}`, issue_date: day(later, 12), service_date: head.service_date }, [...la, ...lb].map((l) => ({ ...l })));
      add({ category: 'Gyűjtőszámla, ami már egyenként kiszámlázott fuvarokat számláz újra', kind: 'anomaly', type: 'duplicate_invoice', ref_id: id, note: `${a.id} + ${b.id}` });
    }
  }
  // 3. Supplementary invoice: "freight top-up" on a second invoice (first invoice is correct)
  for (const o of take(3, subEUR)) {
    const head = invOf(String(o.id), 'inbound')[0];
    const extra = Math.round(c(o.subcontractor_cost) * 0.08);
    addInvoice({ ...head, invoice_no: `${o.subcontractor_id}-KIEG-${invSeq + 1}`, issue_date: day(String(head.issue_date), 6) }, [{ order_id: o.id, kind: 'freight', description: 'Fuvardíj kiegészítés', quantity: '1', unit_price: m(extra), amount: m(extra) }]);
    add({ category: 'Pótszámla: a túlszámlázás egy második számlán jön', kind: 'anomaly', type: 'subcontractor_overbilled', ref_id: String(o.id), note: '+8% külön számlán' });
  }
  // 4. Overbilling just above the tolerance
  for (const o of take(2, subEUR)) {
    const agreed = c(o.subcontractor_cost);
    const tol = Math.max(500, Math.round(agreed * 0.01));
    const inv = invOf(String(o.id), 'inbound')[0];
    const fl = linesOf(String(inv.id)).find((l) => l.kind === 'freight')!;
    fl.amount = fl.unit_price = m(agreed + tol + 50);
    retotal(String(inv.id));
    add({ category: 'Túlszámlázás épp a tolerancia fölött (+0,50 €)', kind: 'anomaly', type: 'subcontractor_overbilled', ref_id: String(o.id), note: 'határeset' });
  }
  // 5. Non-contracted fee hidden as a "freight" line
  for (const o of take(2, subEUR)) {
    const inv = invOf(String(o.id), 'inbound')[0];
    T.invoice_lines.push({ id: `IL-H${String(++lineSeq).padStart(4, '0')}`, invoice_id: inv.id, line_no: linesOf(String(inv.id)).length + 1, order_id: o.id, kind: 'freight', description: 'Plombadíj', quantity: '1', unit_price: '35.00', amount: '35.00' });
    retotal(String(inv.id));
    add({ category: 'Nem szerződött díj fuvardíj-sornak álcázva', kind: 'anomaly', type: 'unauthorized_surcharge', alsoAccept: ['subcontractor_overbilled'], ref_id: String(o.id), note: 'Plombadíj freight sorként' });
  }
  // 6. Waiting billed only partly (1 h of 3 h)
  for (const o of take(3, (x) => sameDayAfterShift(String(x.id), 200))) {
    const id = String(o.id);
    const ad = ev(id, 'arrival_delivery'), us = ev(id, 'unloading_start');
    const delta = 270 - Math.round((Date.parse(String(us.ts)) - Date.parse(String(ad.ts))) / 60000);
    shiftAfter(id, 'unloading_start', delta);
    const inv = invOf(id, 'outbound')[0];
    const t = tariff(o.customer_id);
    T.invoice_lines.filter((l) => l.invoice_id === inv.id && l.kind === 'waiting').forEach((l) => (l.amount = '0.00'));
    T.invoice_lines.push({ id: `IL-H${String(++lineSeq).padStart(4, '0')}`, invoice_id: inv.id, line_no: 9, order_id: id, kind: 'waiting', description: 'Várakozás 1 óra', quantity: '1', unit_price: t.wait_rate_per_hour, amount: t.wait_rate_per_hour });
    retotal(String(inv.id));
    add({ category: 'Várakozás részben kiszámlázva (1 óra a 2,5 helyett)', kind: 'anomaly', type: 'unbilled_waiting_time', ref_id: id, note: '270 perc lerakási várakozás' });
  }
  // 7. Long waiting at LOADING (not unloading), not billed
  for (const o of take(3, (x) => sameDayAfterShift(String(x.id), 220))) {
    const id = String(o.id);
    const ap = ev(id, 'arrival_pickup'), ls = ev(id, 'loading_start');
    const delta = 230 - Math.round((Date.parse(String(ls.ts)) - Date.parse(String(ap.ts))) / 60000);
    shiftAfter(id, 'loading_start', delta);
    add({ category: 'Hosszú várakozás felrakáskor, nem számlázva', kind: 'anomaly', type: 'unbilled_waiting_time', ref_id: id, note: '230 perc felrakási várakozás' });
  }
  // 8. TRAP: order number mistyped on the customer invoice (the order IS invoiced)
  for (const [i, o] of take(2).entries()) {
    const id = String(o.id);
    const inv = invOf(id, 'outbound')[0];
    const typo = i === 0 ? id.toLowerCase() : id.replace('ORD-2026-', 'ORD 2026/');
    T.invoice_lines.filter((l) => l.invoice_id === inv.id).forEach((l) => (l.order_id = typo));
    add({ category: 'CSAPDA: elgépelt fuvarszám a vevői számlán (a fuvar ki van számlázva)', kind: 'trap', type: null, ref_id: id, note: `számlán: "${typo}"` });
  }
  // 9. Negative margin of only ~0,60 € in mixed currency
  for (const o of take(2, (x) => x.customer_currency === 'HUF' && subEUR(x))) {
    const rate = fx.get(String(o.planned_pickup))!;
    const revEurC = Math.round(c(o.customer_price) / rate);
    o.subcontractor_cost = m(revEurC + 60);
    const inv = invOf(String(o.id), 'inbound')[0];
    const fl = linesOf(String(inv.id)).find((l) => l.kind === 'freight')!;
    fl.amount = fl.unit_price = o.subcontractor_cost;
    retotal(String(inv.id));
    add({ category: 'Minimális negatív fedezet vegyes devizában (≈0,60 €)', kind: 'anomaly', type: 'negative_margin', ref_id: String(o.id), note: 'HUF bevétel, EUR költség' });
  }
  // 10. TRAP: under-billed, then corrected with a supplementary customer invoice
  for (const o of take(2)) {
    const id = String(o.id);
    const inv = invOf(id, 'outbound')[0];
    const fl = linesOf(String(inv.id)).find((l) => l.kind === 'freight')!;
    const price = c(o.customer_price);
    const low = Math.round(price * 0.9 / 100) * 100;
    fl.amount = fl.unit_price = m(low);
    retotal(String(inv.id));
    addInvoice({ ...inv, invoice_no: `NV-HELY-${invSeq + 1}`, issue_date: day(String(inv.issue_date), 5) }, [{ order_id: id, kind: 'freight', description: `Helyesbítő számla ${inv.invoice_no}`, quantity: '1', unit_price: m(price - low), amount: m(price - low) }]);
    add({ category: 'CSAPDA: alulszámlázás, amit helyesbítő számla már rendezett', kind: 'trap', type: null, ref_id: id, note: 'nincs teendő' });
  }
  // 11. Customer billed twice (our own outbound duplicate → angry customer, credit note risk)
  for (const o of take(3)) {
    const inv = invOf(String(o.id), 'outbound')[0];
    const id = addInvoice({ ...inv, invoice_no: `NV-2026-D${invSeq + 1}`, issue_date: day(String(inv.issue_date), 3) }, linesOf(String(inv.id)).map((l) => ({ ...l })));
    add({ category: 'Saját vevői számla kétszer kiállítva', kind: 'anomaly', type: 'duplicate_invoice', ref_id: id, note: `${o.id} a vevőnek kétszer` });
  }
  // 12. POD received but not signed
  for (const o of take(2)) {
    const pod = T.documents.find((d) => d.order_id === o.id && d.kind === 'POD')!;
    pod.signed = false;
    add({ category: 'POD beérkezett, de aláírás nélkül', kind: 'anomaly', type: 'missing_pod', ref_id: String(o.id), note: 'aláíratlan' });
  }
  // 13. Fuel surcharge allowed by contract but above the cap (7,5% vs 6%)
  for (const o of take(2, (x) => subEUR(x) && c(x.subcontractor_cost) >= 50000 && (tariff(x.subcontractor_id).allowed_surcharges as string[]).includes('fuel_surcharge'))) { // excess must exceed the 5 € tolerance
    const inv = invOf(String(o.id), 'inbound')[0];
    const amt = Math.round(c(o.subcontractor_cost) * 0.075);
    T.invoice_lines.push({ id: `IL-H${String(++lineSeq).padStart(4, '0')}`, invoice_id: inv.id, line_no: 9, order_id: o.id, kind: 'fuel_surcharge', description: 'Üzemanyag-pótdíj 7,5%', quantity: '1', unit_price: m(amt), amount: m(amt) });
    retotal(String(inv.id));
    add({ category: 'Engedélyezett pótdíj, de a plafon fölött (7,5% a 6% helyett)', kind: 'anomaly', type: 'unauthorized_surcharge', ref_id: String(o.id), note: 'plafon 6%' });
  }
  // 14. Subcontractor agreed in HUF but invoices in EUR: one correct (trap), one +8% (anomaly)
  {
    const [ok, over] = take(2, (x) => x.subcontractor_currency === 'HUF');
    for (const [o, factor] of [[ok, 1], [over, 1.08]] as const) {
      const inv = invOf(String(o.id), 'inbound')[0];
      const rate = fx.get(String(inv.service_date))!;
      inv.currency = 'EUR';
      for (const l of linesOf(String(inv.id))) l.amount = l.unit_price = m(Math.round((c(l.amount) / rate) * (l.kind === 'freight' ? factor : 1)));
      retotal(String(inv.id));
      if (factor === 1) add({ category: 'CSAPDA: HUF-ban szerződött alvállalkozó EUR-ban számláz, helyes összeggel', kind: 'trap', type: null, ref_id: String(o.id), note: 'árfolyamon átszámolva egyezik' });
      else add({ category: 'HUF-ban szerződött, EUR-ban számláz, +8% túlszámlázással', kind: 'anomaly', type: 'subcontractor_overbilled', ref_id: String(o.id), note: 'devizaváltás mögé bújt' });
    }
  }
  // 15. GPS gap: unloading_start missing, only the POD remark proves the waiting
  for (const o of take(2, (x) => sameDayAfterShift(String(x.id), 200))) {
    const id = String(o.id);
    const ad = ev(id, 'arrival_delivery'), us = ev(id, 'unloading_start');
    const delta = 210 - Math.round((Date.parse(String(us.ts)) - Date.parse(String(ad.ts))) / 60000);
    shiftAfter(id, 'unloading_start', delta);
    T.shipment_events = T.shipment_events.filter((e) => !(e.order_id === id && e.kind === 'unloading_start'));
    const pod = T.documents.find((d) => d.order_id === id && d.kind === 'POD')!;
    pod.remarks = 'Várakozás 210 perc';
    add({ category: 'GPS-kiesés: a várakozást csak a POD-megjegyzés bizonyítja', kind: 'anomaly', type: 'unbilled_waiting_time', ref_id: id, note: 'unloading_start esemény hiányzik' });
  }
  // 16. Packaging came back, but only half of it
  {
    const outs = T.warehouse_movements.filter((w) => w.kind === 'packaging_out' && !busy.has(String(w.id)) && String(w.expected_return) < '2026-11-20');
    for (const w of pickN(outs.filter((x) => T.warehouse_movements.some((y) => y.ref_movement_id === x.id)), 2)) {
      const back = T.warehouse_movements.find((y) => y.ref_movement_id === w.id)!;
      back.qty = Math.floor(Number(w.qty) / 2);
      add({ category: 'Göngyöleg csak félig érkezett vissza', kind: 'anomaly', type: 'missing_packaging_return', ref_id: String(w.id), note: `${w.qty} ki, ${back.qty} vissza` });
    }
  }
  // 17. TRAP: a long wait the contract already covers (free window raised to 240 min for this customer)
  if (masterChanges) {
    const o = take(1, (x) => sameDayAfterShift(String(x.id), 150) && T.transport_orders.filter((y) => y.customer_id === x.customer_id).length === 1)[0];
    if (o) {
      const id = String(o.id);
      const ad = ev(id, 'arrival_delivery'), us = ev(id, 'unloading_start');
      shiftAfter(id, 'unloading_start', 200 - Math.round((Date.parse(String(us.ts)) - Date.parse(String(ad.ts))) / 60000));
      tariff(o.customer_id).free_wait_min = 240;
      add({ category: 'CSAPDA: hosszú várakozás, de a szerződés 240 perc ingyenes állást enged', kind: 'trap', type: null, ref_id: id, note: '200 perc < 240' });
    }
  }
  return { base, tables: T, groundTruth: gt, cases };
}
