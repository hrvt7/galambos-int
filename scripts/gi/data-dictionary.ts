// Writes docs/data-dictionary.md from the generator output: every table, column, meaning, example.
import { mkdirSync, writeFileSync } from 'node:fs';
import { generateGi, AS_OF, PERIOD } from '../../lib/gi/generator';

const D: Record<string, { desc: string; cols: Record<string, string> }> = {
  organizations: { desc: 'Szervezet (bérlő). Minden üzleti sor org_id-val elkülönítve.', cols: { id: 'azonosító', name: 'név', base_currency: 'vezetői riportok pénzneme' } },
  data_sources: { desc: 'Adatforrás-nyilvántartás (melyik rendszerből, melyik adapterrel).', cols: { id: 'azonosító', org_id: 'szervezet', system: 'forrásrendszer', adapter: 'adapter neve', description: 'leírás' } },
  fx_rates: { desc: 'Napi HUF/EUR árfolyam (szintetikus véletlen bolyongás 385–410 között).', cols: { day: 'nap', huf_per_eur: '1 EUR forintban' } },
  customers: { desc: 'Ügyfelek (100). Kitalált nevek; a forgalom Pareto-eloszlású.', cols: { id: 'C001–C100', org_id: 'szervezet', name: 'kitalált cégnév', country: 'ország', currency: 'számlázási pénznem (HU → HUF, más → EUR)', industry: 'iparág', vat_no: 'kitalált adószám' } },
  subcontractors: { desc: 'Alvállalkozó fuvarozók (40).', cols: { id: 'S01–S40', org_id: 'szervezet', name: 'kitalált név', country: 'ország', currency: 'számlázási pénznem', vat_no: 'kitalált adószám' } },
  suppliers: { desc: 'Beszállítók (üzemanyagkártya, útdíj, szerviz).', cols: { id: 'azonosító', org_id: 'szervezet', name: 'név', category: 'kategória' } },
  locations: { desc: '5 saját raktár + ügyfelenként egy telephely; valós városok koordinátái a távolsághoz.', cols: { id: 'WH-… vagy LOC-C…', org_id: 'szervezet', name: 'név', kind: 'warehouse | customer_site', city: 'város', country: 'ország', lat: 'szélesség', lon: 'hosszúság', customer_id: 'ügyfél (telephelynél)' } },
  vehicles: { desc: 'Saját flotta (50 jármű).', cols: { id: 'V01–V50', org_id: 'szervezet', plate: 'kitalált rendszám', type: 'típus', fuel_l_per_100km: 'fogyasztás', home_location_id: 'bázis-raktár' } },
  tariffs: { desc: 'Szerződéses feltételek partnerenként: ingyenes várakozás, óradíj, pótdíjak, toleranciák, határidők. A szabálymotor innen olvas, nem a kódból.', cols: { id: 'azonosító', org_id: 'szervezet', party_type: 'customer | subcontractor', party_id: 'partner', currency: 'pénznem', free_wait_min: 'ingyenes várakozás (perc)', wait_rate_per_hour: 'várakozási óradíj', billing_increment_min: 'számlázási egység (perc, megkezdett)', fuel_surcharge_pct: 'vevői üzemanyag-pótdíj %', allowed_surcharges: 'alvállalkozónál engedett pótdíjtípusok', surcharge_cap_pct: 'pótdíjplafon %', amount_tolerance_pct: 'összegtolerancia %', amount_tolerance_abs: 'összegtolerancia abszolút', pod_due_days: 'POD-határidő (nap)', invoice_due_days: 'számlázási határidő (nap)' } },
  transport_orders: { desc: 'Szállítási megbízások (1 000). Vagy saját járművel, vagy alvállalkozóval.', cols: { id: 'ORD-2026-00001…', org_id: 'szervezet', customer_id: 'ügyfél', subcontractor_id: 'alvállalkozó (ha kiadott)', vehicle_id: 'saját jármű (ha nem kiadott)', origin_id: 'felrakó hely', destination_id: 'lerakó hely', planned_pickup: 'tervezett felrakás', distance_km: 'távolság', customer_price: 'megállapodott vevői fuvardíj', customer_currency: 'pénznem', subcontractor_cost: 'megállapodott alvállalkozói díj', subcontractor_currency: 'pénznem', status: 'állapot' } },
  shipment_events: { desc: 'Megbízásonként 8 időbélyeg (érkezés, rakodás, indulás, lerakás). Ebből számolható a várakozás.', cols: { id: 'azonosító', org_id: 'szervezet', order_id: 'megbízás', location_id: 'helyszín', kind: 'eseménytípus', ts: 'időbélyeg (UTC)' } },
  cost_items: { desc: 'Saját flotta költségei megbízásonként (üzemanyag, útdíj, sofőr) és szerviz. Szeptemberben szándékos üzemanyagár-ugrás.', cols: { id: 'azonosító', org_id: 'szervezet', order_id: 'megbízás', vehicle_id: 'jármű', day: 'nap', category: 'fuel | toll | driver | maintenance', amount: 'összeg', currency: 'pénznem', liters: 'liter (üzemanyagnál)' } },
  invoices: { desc: 'Számlafejek (1 500): kimenő vevői, bejövő alvállalkozói és beszállítói.', cols: { id: 'belső azonosító', org_id: 'szervezet', direction: 'outbound | inbound', counterparty_type: 'customer | subcontractor | supplier', counterparty_id: 'partner', invoice_no: 'számlaszám (duplikáció itt látszik)', issue_date: 'kiállítás', service_date: 'teljesítés', currency: 'pénznem', net_total: 'nettó végösszeg', source: 'forrás (csv, pdf …)', extraction_confidence: 'kinyerési bizonyosság (CSV = 1)' } },
  invoice_lines: { desc: 'Számlasorok, megbízáshoz kötve.', cols: { id: 'azonosító', invoice_id: 'számla', line_no: 'sorszám', order_id: 'megbízás', kind: 'freight | waiting | fuel_surcharge | other_surcharge | fuel | toll | maintenance', description: 'szöveg', quantity: 'mennyiség', unit_price: 'egységár', amount: 'összeg' } },
  documents: { desc: 'CMR (1 000) és POD (980) megbízásonként.', cols: { id: 'azonosító', org_id: 'szervezet', order_id: 'megbízás', kind: 'CMR | POD', doc_no: 'dokumentumszám', delivery_date: 'lerakás napja', received_at: 'beérkezés az irodába', signed: 'aláírt', remarks: 'megjegyzés (pl. várakozás)', confidence: 'kinyerési bizonyosság' } },
  warehouse_movements: { desc: 'Raktári mozgások (3 000), benne visszatérő göngyöleg ki- és visszaszállítása.', cols: { id: 'azonosító', org_id: 'szervezet', location_id: 'raktár', customer_id: 'ügyfél', ts: 'időbélyeg', kind: 'inbound | outbound | relocation | packaging_out | packaging_return', item: 'cikk', qty: 'mennyiség', pallets: 'raklap', ref_movement_id: 'visszaszállításnál a kiadás', expected_return: 'várt visszaérkezés' } },
};

const ds = generateGi();
const lines: string[] = [
  '# Adatszótár – Galambos Intelligence szintetikus demóadat',
  '',
  `**Ez kitalált adat.** Egy nem létező cég („Nordvia Logisztika Kft.”) ${PERIOD.from} – ${PERIOD.to} közötti működése, determinisztikus generátorral (\`lib/gi/generator.ts\`). A „mai nap” a demóban ${AS_OF}. Valós Galambos-adatot nem tartalmaz.`,
  '',
  '## Táblák',
  '',
  '| Tábla | Sorok | Leírás |',
  '| --- | ---: | --- |',
  ...Object.entries(ds.tables).map(([t, rows]) => `| \`${t}\` | ${rows.length} | ${D[t]?.desc ?? ''} |`),
  '',
];
for (const [t, rows] of Object.entries(ds.tables)) {
  if (!D[t] || !rows.length) continue;
  lines.push(`## ${t}`, '', D[t].desc, '', '| Mező | Jelentés | Példa |', '| --- | --- | --- |');
  for (const c of Object.keys(rows[0])) {
    const ex = rows.find((r) => r[c] !== null && r[c] !== undefined)?.[c];
    lines.push(`| \`${c}\` | ${D[t].cols[c] ?? ''} | ${ex === undefined ? '' : Array.isArray(ex) ? `{${ex.join(',')}}` : String(ex).slice(0, 40)} |`);
  }
  lines.push('');
}
const by = (xs: { type: string }[]) => Object.entries(xs.reduce<Record<string, number>>((a, x) => ((a[x.type] = (a[x.type] ?? 0) + 1), a), {}));
lines.push('## Beinjektált anomáliák (ground truth)', '', 'A `ground_truth` táblában, csak a mérőpanel használja. A szabálymotor nem látja.', '', '| Típus | Darab |', '| --- | ---: |', ...by(ds.groundTruth).map(([k, v]) => `| \`${k}\` | ${v} |`), '');
lines.push('## Szándékos zaj (erre NEM szabad riasztani)', '', '| Típus | Darab |', '| --- | ---: |', ...by(ds.noise).map(([k, v]) => `| \`${k}\` | ${v} |`), '');
mkdirSync('docs', { recursive: true });
writeFileSync('docs/data-dictionary.md', lines.join('\n'));
console.log('docs/data-dictionary.md', lines.length, 'sor');
