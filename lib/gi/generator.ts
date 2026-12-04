// GALAMBOS INTELLIGENCE – synthetic dataset generator.
// A FICTIONAL logistics company ("Nordvia Logisztika Kft."). Nothing here is Galambos data.
// Deterministic: the same seed always yields the same dataset. Money is computed in integer cents.
import seedrandom from 'seedrandom';

export const ORG_ID = 'demo';
export const AS_OF = '2026-12-01'; // the "today" of the dataset
export const PERIOD = { from: '2026-06-01', to: '2026-11-30' };

type Row = Record<string, string | number | boolean | null | string[]>;
export interface GiDataset {
  tables: Record<string, Row[]>; // insert order = key order (FK-safe)
  groundTruth: GroundTruth[];
  noise: { type: string; ref_id: string; note: string }[];
}
export interface GroundTruth {
  type: string;
  ref_table: string;
  ref_id: string;
  expected: string | null;
  actual: string | null;
  note: string;
}

const CITIES: [string, string, number, number][] = [
  ['Győr', 'HU', 47.68, 17.63], ['Budapest', 'HU', 47.5, 19.04], ['Sopron', 'HU', 47.68, 16.58], ['Zalaegerszeg', 'HU', 46.84, 16.84],
  ['Veszprém', 'HU', 47.09, 17.91], ['Székesfehérvár', 'HU', 47.19, 18.41], ['Kecskemét', 'HU', 46.91, 19.69], ['Debrecen', 'HU', 47.53, 21.63],
  ['Miskolc', 'HU', 48.1, 20.78], ['Pécs', 'HU', 46.07, 18.23], ['Szeged', 'HU', 46.25, 20.15], ['Tatabánya', 'HU', 47.58, 18.39],
  ['Esztergom', 'HU', 47.79, 18.74], ['Mosonmagyaróvár', 'HU', 47.87, 17.27], ['Körmend', 'HU', 47.01, 16.61], ['Pápa', 'HU', 47.33, 17.47],
  ['Wien', 'AT', 48.21, 16.37], ['Graz', 'AT', 47.07, 15.44], ['Linz', 'AT', 48.31, 14.29], ['Salzburg', 'AT', 47.81, 13.05],
  ['St. Pölten', 'AT', 48.2, 15.62], ['Wiener Neustadt', 'AT', 47.81, 16.24], ['Klagenfurt', 'AT', 46.62, 14.31],
  ['München', 'DE', 48.14, 11.58], ['Nürnberg', 'DE', 49.45, 11.08], ['Regensburg', 'DE', 49.01, 12.1], ['Ingolstadt', 'DE', 48.77, 11.43],
  ['Stuttgart', 'DE', 48.78, 9.18], ['Bratislava', 'SK', 48.15, 17.11], ['Trnava', 'SK', 48.38, 17.59], ['Žilina', 'SK', 49.22, 18.74],
  ['Brno', 'CZ', 49.2, 16.61], ['Praha', 'CZ', 50.08, 14.44], ['Ljubljana', 'SI', 46.06, 14.51], ['Maribor', 'SI', 46.55, 15.65],
];
const WAREHOUSES: [string, string][] = [
  ['WH-GYR', 'Győr'], ['WH-MMO', 'Mosonmagyaróvár'], ['WH-ZEG', 'Zalaegerszeg'], ['WH-TAT', 'Tatabánya'], ['WH-SZF', 'Székesfehérvár'],
];
const SYL_A = ['Ver', 'Tal', 'Mor', 'Kes', 'Lin', 'Dra', 'Ost', 'Bel', 'Fen', 'Gar', 'Ruv', 'Sel', 'Vix', 'Nor', 'Ark', 'Zen'];
const SYL_B = ['oxa', 'ika', 'tek', 'ora', 'entis', 'ila', 'umo', 'aris', 'eon', 'ivo'];
const IND_HU: [string, string][] = [['Fémtechnika', 'autóipar'], ['Autóalkatrész', 'autóipar'], ['Élelmiszer', 'élelmiszeripar'], ['Csomagolás', 'csomagolóipar'], ['Műanyag', 'műanyagipar'], ['Kereskedelmi', 'kereskedelem'], ['Elektronika', 'elektronika'], ['Bútor', 'bútoripar']];
const IND_DE: [string, string][] = [['Metall', 'autóipar'], ['Komponenten', 'autóipar'], ['Food', 'élelmiszeripar'], ['Verpackung', 'csomagolóipar'], ['Kunststoff', 'műanyagipar'], ['Handel', 'kereskedelem'], ['Elektronik', 'elektronika']];

export function generateGi(seed = 'galambos-intelligence-2026'): GiDataset {
  const rng = seedrandom(seed);
  const r = () => rng();
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const uni = (a: number, b: number) => a + r() * (b - a);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const shuffle = <T>(xs: T[]) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  const cents = (x: number) => Math.round(x * 100);
  const money = (c: number) => (c / 100).toFixed(2);
  const cap = (iso: string) => (iso > AS_OF ? AS_OF : iso);
  const day = (iso: string, add = 0) => {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + add);
    return d.toISOString().slice(0, 10);
  };
  const addMin = (ts: string, m: number) => new Date(Date.parse(ts) + Math.round(m) * 60000).toISOString();
  const km = (a: [number, number], b: [number, number]) => {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return Math.max(15, Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.25));
  };

  const T: Record<string, Row[]> = {
    organizations: [{ id: ORG_ID, name: 'Nordvia Logisztika Kft. (szintetikus demóadat)', base_currency: 'EUR' }],
    data_sources: [{ id: 'src-generator', org_id: ORG_ID, system: 'generator', adapter: 'seed', description: 'Szintetikus demóadat, seed: ' + seed }],
    fx_rates: [], customers: [], subcontractors: [], suppliers: [], locations: [], vehicles: [], tariffs: [],
    transport_orders: [], shipment_events: [], cost_items: [], invoices: [], invoice_lines: [], documents: [], warehouse_movements: [],
  };
  const gt: GroundTruth[] = [];
  const noise: GiDataset['noise'] = [];

  // ---- FX: daily random walk around 398 HUF/EUR ----
  const fx = new Map<string, number>();
  let rate = 398;
  for (let d = '2026-05-25'; d <= '2026-12-05'; d = day(d, 1)) {
    rate = Math.min(410, Math.max(385, rate + uni(-0.6, 0.6)));
    fx.set(d, Math.round(rate * 10000) / 10000);
    T.fx_rates.push({ day: d, huf_per_eur: fx.get(d)!.toFixed(4) });
  }
  const toCur = (eurCents: number, cur: string, d: string) =>
    cur === "EUR" ? eurCents : Math.round((eurCents * fx.get(d)!) / 100) * 100; // HUF, rounded to whole forint (value in cents)

  // ---- Locations: warehouses ----
  const cityOf = (name: string) => CITIES.find((c) => c[0] === name)!;
  for (const [id, city] of WAREHOUSES) {
    const c = cityOf(city);
    T.locations.push({ id, org_id: ORG_ID, name: `Raktár ${city}`, kind: 'warehouse', city, country: c[1], lat: c[2], lon: c[3], customer_id: null });
  }

  // ---- Customers (100) with one site each; Pareto weights ----
  const countries = [...Array(55).fill('HU'), ...Array(20).fill('AT'), ...Array(12).fill('DE'), ...Array(6).fill('SK'), ...Array(4).fill('CZ'), ...Array(3).fill('SI')];
  const usedNames = new Set<string>();
  const customers: { id: string; currency: string; site: string; weight: number }[] = [];
  for (let i = 1; i <= 100; i++) {
    const country = countries[i - 1];
    const hu = country === 'HU';
    let name: string;
    let industry: string;
    do {
      const [suffix, ind] = pick(hu ? IND_HU : IND_DE);
      name = `${pick(SYL_A)}${pick(SYL_B)} ${suffix} ${hu ? 'Kft.' : country === 'AT' || country === 'DE' ? 'GmbH' : 's.r.o.'}`;
      industry = ind;
    } while (usedNames.has(name));
    usedNames.add(name);
    const id = `C${pad(i, 3)}`;
    const currency = hu ? 'HUF' : 'EUR';
    const city = pick(CITIES.filter((c) => c[1] === country));
    const site = `LOC-${id}`;
    T.customers.push({ id, org_id: ORG_ID, name, country, currency, industry: industry!, vat_no: hu ? `${int(10000000, 29999999)}-2-${pad(int(2, 44), 2)}` : `${country}U${int(10000000, 99999999)}` });
    T.locations.push({ id: site, org_id: ORG_ID, name: `${name} telephely`, kind: 'customer_site', city: city[0], country, lat: city[2], lon: city[3], customer_id: id });
    const fuelPct = pick([0, 0, 0, 0, 0, 0, 4, 6, 8]);
    T.tariffs.push({
      id: `TAR-${id}`, org_id: ORG_ID, party_type: 'customer', party_id: id, currency,
      free_wait_min: 120, wait_rate_per_hour: currency === 'EUR' ? '45.00' : '18000.00', billing_increment_min: 30,
      fuel_surcharge_pct: fuelPct.toFixed(2), allowed_surcharges: [], surcharge_cap_pct: '0.00',
      amount_tolerance_pct: '1.00', amount_tolerance_abs: currency === 'EUR' ? '5.00' : '2000.00', pod_due_days: 7, invoice_due_days: 10,
    });
    customers.push({ id, currency, site, weight: 1 / Math.pow(i, 0.9) }); // Pareto-like
  }
  const wTotal = customers.reduce((a, c) => a + c.weight, 0);
  const pickCustomer = () => {
    let x = r() * wTotal;
    for (const c of customers) if ((x -= c.weight) <= 0) return c;
    return customers[customers.length - 1];
  };
  const tariffOf = (partyId: string) => T.tariffs.find((t) => t.party_id === partyId)!;

  // ---- Subcontractors (40) ----
  const subs: { id: string; currency: string; priceFactor: number; fuelAllowed: boolean }[] = [];
  for (let i = 1; i <= 40; i++) {
    const country = pick(['HU', 'HU', 'HU', 'SK', 'PL', 'RO', 'AT']);
    const id = `S${pad(i, 2)}`;
    const currency = country === 'HU' ? 'HUF' : 'EUR';
    const fuelAllowed = r() < 0.5;
    T.subcontractors.push({ id, org_id: ORG_ID, name: `${pick(SYL_A)}${pick(SYL_B)} ${pick(['Trans', 'Cargo', 'Fuvar', 'Spedition', 'Logistik'])} ${country === 'HU' ? 'Kft.' : country === 'AT' ? 'GmbH' : 's.r.o.'}`, country, currency, vat_no: `${country}${int(10000000, 99999999)}` });
    T.tariffs.push({
      id: `TAR-${id}`, org_id: ORG_ID, party_type: 'subcontractor', party_id: id, currency,
      free_wait_min: 120, wait_rate_per_hour: '0.00', billing_increment_min: 30, fuel_surcharge_pct: '0.00',
      allowed_surcharges: fuelAllowed ? ['fuel_surcharge'] : [], surcharge_cap_pct: fuelAllowed ? '6.00' : '0.00',
      amount_tolerance_pct: '1.00', amount_tolerance_abs: currency === 'EUR' ? '5.00' : '2000.00', pod_due_days: 7, invoice_due_days: 30,
    });
    subs.push({ id, currency, priceFactor: uni(0.95, 1.05), fuelAllowed });
  }
  T.suppliers.push(
    { id: 'SUP-FUEL', org_id: ORG_ID, name: 'Üzemanyagkártya-kibocsátó (szintetikus)', category: 'fuel' },
    { id: 'SUP-TOLL', org_id: ORG_ID, name: 'Útdíj-szolgáltató (szintetikus)', category: 'toll' },
    { id: 'SUP-GARAGE', org_id: ORG_ID, name: 'Szerviz Partner (szintetikus)', category: 'maintenance' },
  );

  // ---- Vehicles (50) ----
  for (let i = 1; i <= 50; i++) {
    T.vehicles.push({ id: `V${pad(i, 2)}`, org_id: ORG_ID, plate: `AA ${pick(['BC', 'DE', 'FG', 'HK', 'LM'])}-${pad(100 + i, 3)}`, type: pick(['nyerges vontató', 'nyerges vontató', 'szóló 12 t']), fuel_l_per_100km: uni(27, 33).toFixed(1), home_location_id: pick(WAREHOUSES)[0] });
  }

  // ---- Orders (1000) ----
  const workdays: string[] = [];
  for (let d = PERIOD.from; d <= PERIOD.to; d = day(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) workdays.push(d);
  }
  const loc = (id: string) => T.locations.find((l) => l.id === id)!;
  const fuelPrice = (d: string) => (d.slice(0, 7) === '2026-09' ? 1.75 : 1.48); // € / litre; September spike
  const delayedSite = 'LOC-C004'; // a big customer's site with repeated unloading delays
  gt.push({ type: 'repeated_delay', ref_table: 'locations', ref_id: delayedSite, expected: '≤ 90 perc várakozás', actual: '140–260 perc a lerakások kb. 70%-ánál', note: 'Ismétlődő késés egy ügyfél telephelyén (C modul).' });
  gt.push({ type: 'cost_increase', ref_table: 'cost_items', ref_id: '2026-09', expected: '1,48 €/l', actual: '1,75 €/l', note: 'Szokatlan üzemanyagköltség-növekedés szeptemberben (A modul).' });

  type Ord = { id: string; cust: (typeof customers)[number]; sub?: (typeof subs)[number]; vehicle?: string; km: number; date: string; eurPriceC: number; deliveredAt?: string; delivery?: string; pickupWait?: number; deliveryWait?: number };
  const orders: Ord[] = [];
  for (let i = 1; i <= 1000; i++) {
    const cust = pickCustomer();
    const date = workdays[Math.floor((i - 1) * (workdays.length / 1000))];
    const ord: Ord = { id: `ORD-2026-${pad(i, 5)}`, cust, km: 0, date, eurPriceC: 0 };
    if (r() < 0.4) ord.sub = pick(subs);
    else ord.vehicle = `V${pad(int(1, 50), 2)}`;
    orders.push(ord);
  }

  // Anomaly pools: disjoint order sets so the ground truth stays clean.
  const SYSTEMATIC_SUB = 'S07';
  const pool = shuffle(orders.filter((o) => o.sub?.id !== SYSTEMATIC_SUB && o.date <= day(AS_OF, -12)));
  const take = (n: number, pred: (o: Ord) => boolean = () => true) => {
    const out: Ord[] = [];
    for (let i = 0; i < pool.length && out.length < n; i++) if (pred(pool[i])) out.push(...pool.splice(i--, 1));
    if (out.length < n) throw new Error('anomaly pool exhausted');
    return out;
  };
  const set = (xs: Ord[]) => new Set(xs.map((o) => o.id));
  const negMargin = set(take(12, (o) => !!o.sub));
  const overbilled = set(take(15, (o) => !!o.sub));
  const dupExact = set(take(10, (o) => !!o.sub));
  const dupReissue = set(take(5, (o) => !!o.sub));
  const unauthorized = set(take(10, (o) => !!o.sub));
  const roundingNoise = set(take(20, (o) => !!o.sub));
  const fuelNoise = set(take(10, (o) => !!o.sub && o.sub.fuelAllowed));
  const unbilledWait = set(take(30));
  const billedWaitNoise = set(take(15));
  const underbilled = set(take(10));
  const notInvoiced = set(take(8, (o) => o.date >= '2026-10-01' && o.date <= '2026-11-12'));
  const missingPod = set(take(20, (o) => o.date <= day(AS_OF, -12)));
  const latePodNoise = set(take(10));
  const dateMismatch = set(take(10));

  // ---- Per order: master row, events, costs, documents, invoices ----
  let evSeq = 0, costSeq = 0, invSeq = 0, lineSeq = 0, docSeq = 0;
  const subInvNo: Record<string, number> = {};
  const addInvoice = (inv: Row, lines: Omit<Row, 'id' | 'invoice_id' | 'line_no'>[]) => {
    const id = `INV-${pad(++invSeq, 5)}`;
    let total = 0;
    lines.forEach((l, k) => {
      T.invoice_lines.push({ id: `IL-${pad(++lineSeq, 6)}`, invoice_id: id, line_no: k + 1, ...l });
      total += cents(Number(l.amount));
    });
    T.invoices.push({ id, org_id: ORG_ID, source: 'csv', extraction_confidence: '1.000', ...inv, net_total: money(total) });
    return id;
  };
  const waitCharge = (waitMin: number, tariff: Row) => {
    const billable = Math.max(0, waitMin - Number(tariff.free_wait_min));
    const inc = Number(tariff.billing_increment_min);
    const hours = (Math.ceil(billable / inc) * inc) / 60;
    return { hours, amountC: cents(hours * Number(tariff.wait_rate_per_hour)) };
  };

  for (const o of orders) {
    const custTar = tariffOf(o.cust.id);
    let subCostC: number | null = null;

    // Events
    const pickupLoc = r() < 0.5 ? pick(WAREHOUSES)[0] : o.cust.site;
    let destSite = pick(customers).site;
    while (loc(destSite).city === loc(pickupLoc).city) destSite = pick(customers).site;
    if (!unbilledWait.has(o.id) && !billedWaitNoise.has(o.id) && r() < 0.04 && loc(delayedSite).city !== loc(pickupLoc).city) destSite = delayedSite;
    const atDelayed = destSite === delayedSite;
    const pa = new Date(`${o.date}T${pad(int(6, 13), 2)}:${pad(int(0, 59), 2)}:00Z`).toISOString();
    const pWait = int(10, 85);
    const ls = addMin(pa, pWait);
    const le = addMin(ls, int(25, 60));
    const dp = addMin(le, int(5, 20));
    const dist = km([loc(pickupLoc).lat as number, loc(pickupLoc).lon as number], [loc(destSite).lat as number, loc(destSite).lon as number]);
    o.km = dist;
    const transit = (dist / 65) * 60 + (dist > 270 ? 45 : 0) + (dist > 650 ? 540 : 0);
    const ad = addMin(dp, transit);
    let dWait = int(10, 85);
    if (unbilledWait.has(o.id)) dWait = int(150, 300);
    else if (billedWaitNoise.has(o.id)) dWait = int(130, 240);
    else if (atDelayed && r() < 0.7) dWait = int(140, 260);
    const us = addMin(ad, dWait);
    const ue = addMin(us, int(25, 60));
    const dl = addMin(ue, int(5, 15));
    o.pickupWait = pWait;
    o.deliveryWait = dWait;
    o.deliveredAt = dl;
    o.delivery = dl.slice(0, 10);
    // Price on the actual route distance
    o.eurPriceC = cents(95 + dist * uni(1.3, 1.7));
    const finalPriceC = toCur(o.eurPriceC, o.cust.currency, o.date);
    if (o.sub) {
      const factor = negMargin.has(o.id) ? uni(1.04, 1.18) : uni(0.78, 0.88) * o.sub.priceFactor;
      subCostC = toCur(Math.round(o.eurPriceC * factor), o.sub.currency, o.date);
      if (negMargin.has(o.id)) gt.push({ type: 'negative_margin', ref_table: 'transport_orders', ref_id: o.id, expected: '≥ 0', actual: 'negatív fedezet', note: 'Az alvállalkozói díj magasabb a vevői árnál.' });
    }
    T.transport_orders.push({
      id: o.id, org_id: ORG_ID, customer_id: o.cust.id, subcontractor_id: o.sub?.id ?? null, vehicle_id: o.vehicle ?? null,
      origin_id: pickupLoc, destination_id: destSite, planned_pickup: o.date, distance_km: dist,
      customer_price: money(finalPriceC), customer_currency: o.cust.currency,
      subcontractor_cost: subCostC === null ? null : money(subCostC), subcontractor_currency: o.sub?.currency ?? null, status: 'delivered',
    });
    for (const [kind, ts, l] of [['arrival_pickup', pa, pickupLoc], ['loading_start', ls, pickupLoc], ['loading_end', le, pickupLoc], ['departure_pickup', dp, pickupLoc], ['arrival_delivery', ad, destSite], ['unloading_start', us, destSite], ['unloading_end', ue, destSite], ['delivered', dl, destSite]] as const) {
      T.shipment_events.push({ id: `EV-${pad(++evSeq, 6)}`, org_id: ORG_ID, order_id: o.id, location_id: l, kind, ts });
    }

    // Own-fleet costs (EUR)
    if (o.vehicle) {
      const v = T.vehicles.find((x) => x.id === o.vehicle)!;
      const liters = (dist * Number(v.fuel_l_per_100km)) / 100;
      const driverH = dist / 62 + 2.5;
      T.cost_items.push(
        { id: `CI-${pad(++costSeq, 6)}`, org_id: ORG_ID, order_id: o.id, vehicle_id: o.vehicle, day: o.date, category: 'fuel', amount: money(cents(liters * fuelPrice(o.date))), currency: 'EUR', liters: liters.toFixed(1) },
        { id: `CI-${pad(++costSeq, 6)}`, org_id: ORG_ID, order_id: o.id, vehicle_id: o.vehicle, day: o.date, category: 'toll', amount: money(cents(dist * 0.19)), currency: 'EUR', liters: null },
        { id: `CI-${pad(++costSeq, 6)}`, org_id: ORG_ID, order_id: o.id, vehicle_id: o.vehicle, day: o.date, category: 'driver', amount: money(cents(driverH * 24)), currency: 'EUR', liters: null },
      );
    }

    // Documents
    T.documents.push({ id: `DOC-${pad(++docSeq, 5)}`, org_id: ORG_ID, order_id: o.id, kind: 'CMR', doc_no: `CMR-${o.id.slice(-5)}`, delivery_date: o.delivery, received_at: cap(day(o.delivery, int(0, 2))), signed: true, remarks: null, confidence: '1.000' });
    if (missingPod.has(o.id)) {
      gt.push({ type: 'missing_pod', ref_table: 'transport_orders', ref_id: o.id, expected: 'aláírt POD 7 napon belül', actual: 'nincs POD', note: '' });
    } else {
      const late = latePodNoise.has(o.id);
      if (late) noise.push({ type: 'late_pod_within_due', ref_id: o.id, note: 'POD 4–6 nap késéssel, a 7 napos határidőn belül' });
      T.documents.push({ id: `DOC-${pad(++docSeq, 5)}`, org_id: ORG_ID, order_id: o.id, kind: 'POD', doc_no: `POD-${o.id.slice(-5)}`, delivery_date: o.delivery, received_at: cap(day(o.delivery, late ? int(4, 6) : int(0, 3))), signed: true, remarks: dWait > 120 ? `Várakozás ${dWait} perc` : null, confidence: '1.000' });
    }

    // Outbound (customer) invoice
    if (notInvoiced.has(o.id)) {
      gt.push({ type: 'order_not_invoiced', ref_table: 'transport_orders', ref_id: o.id, expected: money(finalPriceC), actual: 'nincs számla', note: '' });
    } else {
      const freightC = underbilled.has(o.id) ? Math.round((finalPriceC * uni(0.85, 0.94)) / 100) * 100 : finalPriceC;
      if (underbilled.has(o.id)) gt.push({ type: 'customer_underbilled', ref_table: 'transport_orders', ref_id: o.id, expected: money(finalPriceC), actual: money(freightC), note: '' });
      const lines: Omit<Row, 'id' | 'invoice_id' | 'line_no'>[] = [{ order_id: o.id, kind: 'freight', description: `Fuvardíj ${o.id}`, quantity: '1', unit_price: money(freightC), amount: money(freightC) }];
      const pct = Number(custTar.fuel_surcharge_pct);
      if (pct > 0) {
        const fs = Math.round((finalPriceC * pct) / 100);
        lines.push({ order_id: o.id, kind: 'fuel_surcharge', description: `Üzemanyag-pótdíj ${pct}%`, quantity: '1', unit_price: money(fs), amount: money(fs) });
      }
      const wPick = waitCharge(pWait, custTar), wDel = waitCharge(dWait, custTar);
      const totalWaitC = wPick.amountC + wDel.amountC;
      if (totalWaitC > 0) {
        if (unbilledWait.has(o.id)) {
          gt.push({ type: 'unbilled_waiting_time', ref_table: 'transport_orders', ref_id: o.id, expected: money(totalWaitC), actual: '0.00', note: `lerakási várakozás ${dWait} perc` });
        } else {
          if (billedWaitNoise.has(o.id)) noise.push({ type: 'waiting_billed_correctly', ref_id: o.id, note: `${dWait} perc, helyesen kiszámlázva` });
          lines.push({ order_id: o.id, kind: 'waiting', description: `Várakozás ${wPick.hours + wDel.hours} óra`, quantity: String(wPick.hours + wDel.hours), unit_price: String(custTar.wait_rate_per_hour), amount: money(totalWaitC) });
        }
      }
      const issue = (() => { const d = day(o.delivery, int(1, 5)); return d > AS_OF ? AS_OF : d; })();
      const service = dateMismatch.has(o.id) ? cap(day(o.delivery, int(4, 9))) : o.delivery;
      if (dateMismatch.has(o.id)) gt.push({ type: 'date_mismatch', ref_table: 'transport_orders', ref_id: o.id, expected: o.delivery, actual: service, note: 'A számla teljesítési dátuma eltér a CMR lerakási dátumától' });
      addInvoice({ direction: 'outbound', counterparty_type: 'customer', counterparty_id: o.cust.id, invoice_no: `NV-2026-${pad(invSeq + 1, 5)}`, issue_date: issue, service_date: service, currency: o.cust.currency }, lines);
    }

    // Inbound (subcontractor) invoice
    if (o.sub && subCostC !== null) {
      const subTar = tariffOf(o.sub.id);
      let freightC = subCostC;
      if (o.sub.id === SYSTEMATIC_SUB) freightC = Math.round(subCostC * 1.05);
      else if (overbilled.has(o.id)) freightC = Math.round(subCostC * uni(1.04, 1.15));
      else if (roundingNoise.has(o.id)) freightC = Math.round(subCostC * uni(1.001, 1.006));
      if (o.sub.id === SYSTEMATIC_SUB || overbilled.has(o.id))
        gt.push({ type: 'subcontractor_overbilled', ref_table: 'transport_orders', ref_id: o.id, expected: money(subCostC), actual: money(freightC), note: o.sub.id === SYSTEMATIC_SUB ? 'rendszeres +5% túlszámlázás (S07)' : '' });
      if (roundingNoise.has(o.id)) noise.push({ type: 'rounding_within_tolerance', ref_id: o.id, note: '+0,1–0,6%, tolerancián belül' });
      if (o.sub.currency === 'HUF') freightC = Math.round(freightC / 100) * 100;
      const lines: Omit<Row, 'id' | 'invoice_id' | 'line_no'>[] = [{ order_id: o.id, kind: 'freight', description: `Fuvar ${o.id}`, quantity: '1', unit_price: money(freightC), amount: money(freightC) }];
      if (fuelNoise.has(o.id)) {
        const fs = Math.round((subCostC * uni(2, 5.5)) / 100);
        lines.push({ order_id: o.id, kind: 'fuel_surcharge', description: 'Üzemanyag-pótdíj', quantity: '1', unit_price: money(fs), amount: money(fs) });
        noise.push({ type: 'allowed_surcharge', ref_id: o.id, note: 'engedélyezett, plafon alatti pótdíj' });
      }
      if (unauthorized.has(o.id)) {
        const extraC = toCur(cents(uni(40, 180)), o.sub.currency, o.date);
        const useFuel = !subTar.allowed_surcharges || !(subTar.allowed_surcharges as string[]).includes('fuel_surcharge') ? r() < 0.5 : false;
        lines.push({ order_id: o.id, kind: useFuel ? 'fuel_surcharge' : 'other_surcharge', description: useFuel ? 'Üzemanyag-pótdíj' : pick(['Adminisztrációs díj', 'Wartezeit', 'Plombadíj']), quantity: '1', unit_price: money(extraC), amount: money(extraC) });
        gt.push({ type: 'unauthorized_surcharge', ref_table: 'transport_orders', ref_id: o.id, expected: '0.00', actual: money(extraC), note: useFuel ? 'üzemanyag-pótdíj, amit a tarifa nem enged' : 'nem szerződött pótdíj' });
      }
      subInvNo[o.sub.id] = (subInvNo[o.sub.id] ?? 0) + 1;
      const invNo = `${o.sub.id}-2026-${pad(subInvNo[o.sub.id], 4)}`;
      const issueRaw = day(o.delivery, int(3, 15));
      const issue = issueRaw > AS_OF ? AS_OF : issueRaw; // nothing is dated after the analysis day
      const inv = { direction: 'inbound', counterparty_type: 'subcontractor', counterparty_id: o.sub.id, invoice_no: invNo, issue_date: issue, service_date: o.delivery, currency: o.sub.currency };
      const firstId = addInvoice(inv, lines);
      if (dupExact.has(o.id) || dupReissue.has(o.id)) {
        const reissue = dupReissue.has(o.id);
        if (reissue) subInvNo[o.sub.id]++;
        const dupId = addInvoice({ ...inv, invoice_no: reissue ? `${o.sub.id}-2026-${pad(subInvNo[o.sub.id], 4)}` : invNo, issue_date: (() => { const d = day(issue, int(5, 20)); return d > AS_OF ? AS_OF : d; })() }, lines.map((l) => ({ ...l })));
        gt.push({ type: 'duplicate_invoice', ref_table: 'invoices', ref_id: dupId, expected: '1 számla', actual: `2 számla (${firstId})`, note: reissue ? 'új számlaszámmal újraküldve' : 'azonos számlaszám kétszer' });
      }
    }
  }

  // ---- Supplier invoices: weekly fuel card, monthly toll, garage ----
  const ownFuel = T.cost_items.filter((c) => c.category === 'fuel');
  const weeks = new Map<string, number>();
  for (const c of ownFuel) {
    const d = new Date(`${c.day}T00:00:00Z`);
    const monday = day(c.day as string, -((d.getUTCDay() + 6) % 7));
    weeks.set(monday, (weeks.get(monday) ?? 0) + cents(Number(c.amount)));
  }
  for (const [monday, sumC] of [...weeks].sort()) {
    addInvoice({ direction: 'inbound', counterparty_type: 'supplier', counterparty_id: 'SUP-FUEL', invoice_no: `FC-${monday}`, issue_date: day(monday, 8) > AS_OF ? AS_OF : day(monday, 8), service_date: day(monday, 6) > AS_OF ? AS_OF : day(monday, 6), currency: 'EUR' }, [{ order_id: null, kind: 'fuel', description: `Üzemanyagkártya, ${monday} hét`, quantity: '1', unit_price: money(sumC), amount: money(sumC) }]);
  }
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  for (const m of months) {
    const sumC = T.cost_items.filter((c) => c.category === 'toll' && String(c.day).startsWith(m)).reduce((a, c) => a + cents(Number(c.amount)), 0);
    addInvoice({ direction: 'inbound', counterparty_type: 'supplier', counterparty_id: 'SUP-TOLL', invoice_no: `TOLL-${m}`, issue_date: `${m}-28`, service_date: `${m}-28`, currency: 'EUR' }, [{ order_id: null, kind: 'toll', description: `Útdíj ${m}`, quantity: '1', unit_price: money(sumC), amount: money(sumC) }]);
  }
  const targetInvoices = 1500;
  let g = 0;
  while (T.invoices.length < targetInvoices) {
    const d = pick(workdays);
    const amtC = cents(uni(200, 2500));
    const v = pick(T.vehicles);
    addInvoice({ direction: 'inbound', counterparty_type: 'supplier', counterparty_id: 'SUP-GARAGE', invoice_no: `SRV-${pad(++g, 4)}`, issue_date: d, service_date: d, currency: 'EUR' }, [{ order_id: null, kind: 'maintenance', description: `Szerviz ${v.plate}`, quantity: '1', unit_price: money(amtC), amount: money(amtC) }]);
    T.cost_items.push({ id: `CI-${pad(++costSeq, 6)}`, org_id: ORG_ID, order_id: null, vehicle_id: v.id, day: d, category: 'maintenance', amount: money(amtC), currency: 'EUR', liters: null });
  }

  // ---- Warehouse movements (3000) incl. returnable packaging ----
  let wmSeq = 0;
  const topCustomers = customers.slice(0, 30);
  const packOut: Row[] = [];
  for (let i = 0; i < 300; i++) {
    const d = workdays[Math.floor(r() * (workdays.length - 15))];
    const row: Row = { id: `WM-${pad(++wmSeq, 5)}`, org_id: ORG_ID, location_id: pick(WAREHOUSES)[0], customer_id: pick(topCustomers).id, ts: `${d}T${pad(int(6, 18), 2)}:00:00Z`, kind: 'packaging_out', item: pick(['EUR raklap', 'Gitterbox', 'KLT 4315', 'GLT 1208']), qty: int(10, 120), pallets: 0, ref_movement_id: null, expected_return: day(d, 14) };
    packOut.push(row);
    T.warehouse_movements.push(row);
  }
  const missingReturn = new Set(shuffle(packOut.filter((p) => String(p.expected_return) <= day(AS_OF, -5))).slice(0, 8).map((p) => p.id as string));
  for (const p of packOut) {
    if (missingReturn.has(p.id as string)) {
      gt.push({ type: 'missing_packaging_return', ref_table: 'warehouse_movements', ref_id: p.id as string, expected: `visszaérkezés ${p.expected_return}-ig`, actual: 'nem érkezett vissza', note: `${p.qty} db ${p.item}` });
      continue;
    }
    const back = day(String(p.ts), int(3, 13));
    T.warehouse_movements.push({ id: `WM-${pad(++wmSeq, 5)}`, org_id: ORG_ID, location_id: p.location_id, customer_id: p.customer_id, ts: `${back}T${pad(int(6, 18), 2)}:00:00Z`, kind: 'packaging_return', item: p.item, qty: p.qty, pallets: 0, ref_movement_id: p.id, expected_return: null });
  }
  while (T.warehouse_movements.length < 3000) {
    const d = pick(workdays);
    const kind = pick(['inbound', 'inbound', 'outbound', 'outbound', 'relocation']);
    T.warehouse_movements.push({ id: `WM-${pad(++wmSeq, 5)}`, org_id: ORG_ID, location_id: pick(WAREHOUSES)[0], customer_id: pick(topCustomers).id, ts: `${d}T${pad(int(5, 21), 2)}:${pad(int(0, 59), 2)}:00Z`, kind, item: pick(['raklapos áru', 'alkatrész', 'csomagolt élelmiszer', 'gépalkatrész']), qty: int(10, 400), pallets: int(1, 33), ref_movement_id: null, expected_return: null });
  }

  return { tables: T, groundTruth: gt, noise };
}
