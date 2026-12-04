// Synthetic contract documents for the demo company, generated deterministically from the master data
// (partners + tariffs). They stand in for the PDFs a real company would upload: each document has numbered
// sections and page numbers, so an answer can point at "DOK-C004, 3. pont, 1. oldal".
// Everything here is fictional. In production the same Section shape comes out of the document pipeline
// (text extraction / OCR → chunks in Postgres); the search and the assistant tools do not change.
type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

export interface Section {
  ref: string; // "DOK-C004#3"
  document_id: string;
  document_title: string;
  document_kind: 'vevői szerződés' | 'alvállalkozói szerződés' | 'általános feltételek' | 'belső utasítás';
  partner_id: string | null;
  partner: string | null;
  section_no: number;
  section_title: string;
  page: number;
  text: string;
}
export interface DocumentInfo {
  id: string;
  title: string;
  kind: Section['document_kind'];
  partner_id: string | null;
  partner: string | null;
  valid_from: string;
  pages: number;
  sections: number;
}

const VALID_FROM = '2026-01-01';
const huNum = (v: unknown, dec = 0) => Number(v).toLocaleString('hu-HU', { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/ | /g, ' ');
const money = (v: unknown, cur: string) => (cur === 'HUF' ? `${huNum(v)} Ft` : `${huNum(v, 2)} EUR`);
const pct = (v: unknown) => `${huNum(v, Number(v) % 1 ? 1 : 0)}%`;

function build(id: string, title: string, kind: Section['document_kind'], partner: { id: string; name: string } | null, parts: [string, string][]): Section[] {
  // three sections per page, like a short two-three page agreement
  return parts.map(([section_title, text], i) => ({
    ref: `${id}#${i + 1}`, document_id: id, document_title: title, document_kind: kind,
    partner_id: partner?.id ?? null, partner: partner?.name ?? null,
    section_no: i + 1, section_title, page: Math.floor(i / 3) + 1, text,
  }));
}

function customerContract(org: string, c: Row, t: Row): Section[] {
  const cur = String(t.currency);
  const fuel = Number(t.fuel_surcharge_pct);
  return build(`DOK-${c.id}`, `Fuvarozási keretszerződés – ${c.name}`, 'vevői szerződés', { id: String(c.id), name: String(c.name) }, [
    ['Felek és a szerződés tárgya', `A szerződés a ${org} mint Fuvarozó és a ${c.name} (adószám: ${c.vat_no}) mint Megbízó között jött létre. A Fuvarozó a Megbízó eseti megbízásai alapján közúti árufuvarozást végez. A szerződés ${VALID_FROM}-től határozatlan időre szól.`],
    ['Fuvardíj és pénznem', `A fuvardíjat a felek megbízásonként rögzítik, pénzneme ${cur}. A számlázott fuvardíj a megbízásban rögzített díjtól legfeljebb ${pct(t.amount_tolerance_pct)}-kal vagy ${money(t.amount_tolerance_abs, cur)} összeggel térhet el; az ezt meghaladó eltérést a felek egyeztetik.`],
    ['Várakozási idő és állásdíj', `Fel- és lerakodásnál összesen ${t.free_wait_min} perc várakozás díjmentes. Az ezt meghaladó várakozásért a Megbízó állásdíjat fizet: ${money(t.wait_rate_per_hour, cur)} óránként, minden megkezdett ${t.billing_increment_min} perc után arányosan számítva. A várakozás igazolása a jármű telematikai adata vagy a fuvarokmányra vezetett, a címzett által aláírt bejegyzés.`],
    ['Üzemanyag-pótdíj', fuel > 0 ? `A Fuvarozó a fuvardíjra ${pct(fuel)} üzemanyag-pótdíjat számíthat fel, amelyet a számlán külön soron tüntet fel.` : 'A fuvardíj az üzemanyagköltséget tartalmazza, a Fuvarozó üzemanyag-pótdíjat nem számít fel.'],
    ['Fuvarokmányok', `A Fuvarozó a címzett által aláírt átvételi igazolást (POD) a lerakodástól számított ${t.pod_due_days} napon belül megküldi a Megbízónak. Aláírt átvételi igazolás hiányában a Megbízó a fuvardíj megfizetését visszatarthatja.`],
    ['Számlázás', `A Fuvarozó a teljesítést követő ${t.invoice_due_days} napon belül állít ki számlát. A számlán a fuvardíj, az állásdíj és az esetleges pótdíjak külön soron szerepelnek, a megbízás azonosítójának feltüntetésével.`],
    ['Csereeszközök és göngyöleg', 'A Megbízó telephelyére kiszállított visszaváltható csomagolóeszközök (raklap, rácskonténer, műanyag láda) a Fuvarozó tulajdonában maradnak. A Megbízó ezeket a kiszállítást követő 30 napon belül visszaadja; a vissza nem adott eszközök ellenértékét a Fuvarozó kiszámlázhatja.'],
    ['Felmondás és vegyes rendelkezések', 'A szerződést bármelyik fél 60 napos felmondási idővel, írásban felmondhatja. A szerződésben nem szabályozott kérdésekben a Fuvarozó Általános Szállítási Feltételei (DOK-ASZF) irányadók.'],
  ]);
}

function subcontractorContract(org: string, s: Row, t: Row): Section[] {
  const cur = String(t.currency);
  const allowed = (t.allowed_surcharges as string[] | undefined) ?? [];
  return build(`DOK-${s.id}`, `Alvállalkozói fuvarozási szerződés – ${s.name}`, 'alvállalkozói szerződés', { id: String(s.id), name: String(s.name) }, [
    ['Felek és a szerződés tárgya', `A szerződés a ${org} mint Megbízó és a ${s.name} (adószám: ${s.vat_no}) mint Alvállalkozó között jött létre. Az Alvállalkozó a Megbízó eseti megbízásai alapján saját járművével végez közúti árufuvarozást. A szerződés ${VALID_FROM}-től határozatlan időre szól.`],
    ['Alvállalkozói díj és pénznem', `Az alvállalkozói díjat a felek megbízásonként rögzítik, pénzneme ${cur}. Az Alvállalkozó számlája a megbízásban rögzített díjtól legfeljebb ${pct(t.amount_tolerance_pct)}-kal vagy ${money(t.amount_tolerance_abs, cur)} összeggel térhet el. Az ezt meghaladó összeget a Megbízó nem fizeti meg, amíg az eltérést az Alvállalkozó nem igazolja.`],
    ['Pótdíjak', allowed.includes('fuel_surcharge') ? `Az Alvállalkozó üzemanyag-pótdíjat számíthat fel, legfeljebb a megbízásban rögzített díj ${pct(t.surcharge_cap_pct)}-áig. Más pótdíj csak a Megbízó előzetes írásbeli jóváhagyásával számlázható.` : 'Az alvállalkozói díj minden költséget tartalmaz. Az Alvállalkozó üzemanyag-pótdíjat vagy egyéb pótdíjat csak a Megbízó előzetes írásbeli jóváhagyásával számlázhat.'],
    ['Várakozás', `Fel- és lerakodásnál összesen ${t.free_wait_min} perc várakozás az alvállalkozói díj része. Ezen felüli állásdíjra az Alvállalkozó csak akkor jogosult, ha azt a Megbízó a megbízásban külön vállalta.`],
    ['Fuvarokmányok', `Az Alvállalkozó az aláírt átvételi igazolást (POD) és a CMR fuvarlevelet a lerakodástól számított ${t.pod_due_days} napon belül megküldi a Megbízónak. Ezek hiányában a számla nem fogadható be.`],
    ['Számlázás és fizetés', `Az Alvállalkozó fuvaronként egy számlát állít ki, a megbízás azonosítójának feltüntetésével. Ugyanarra a fuvarra ismételten kiállított számlát a Megbízó visszaküldi. A fizetési határidő a szabályos számla beérkezésétől számított ${t.invoice_due_days} nap.`],
    ['Felmondás és vegyes rendelkezések', 'A szerződést bármelyik fél 30 napos felmondási idővel, írásban felmondhatja. A Megbízó azonnali hatállyal felmondhatja a szerződést, ha az Alvállalkozó ismételten a megállapodott díjnál magasabb összeget számláz.'],
  ]);
}

function generalDocs(org: string): Section[] {
  return [
    ...build('DOK-ASZF', `Általános Szállítási Feltételek – ${org}`, 'általános feltételek', null, [
      ['Hatály', `Ezek a feltételek a ${org} minden fuvarozási megbízására vonatkoznak, ha az egyedi szerződés másként nem rendelkezik. Eltérés esetén az egyedi szerződés az irányadó.`],
      ['Megbízás és visszaigazolás', 'A megbízás a Fuvarozó írásbeli visszaigazolásával jön létre. A visszaigazolás tartalmazza a fuvardíjat, a fel- és lerakóhelyet és a tervezett időpontokat.'],
      ['Felelősség', 'A Fuvarozó felelősségére a CMR Egyezmény szabályai irányadók. A Megbízó felel az áru szállításra alkalmas csomagolásáért és a fuvarokmányok adatainak helyességéért.'],
      ['Reklamáció', 'A számlával kapcsolatos kifogást a kézhezvételtől számított 8 napon belül, írásban kell bejelenteni. A határidőn túl bejelentett kifogást a Fuvarozó nem köteles elbírálni.'],
    ]),
    ...build('DOK-UTASITAS-01', 'Belső utasítás az állásdíj és a pótdíjak számlázásáról', 'belső utasítás', null, [
      ['Cél', 'Az utasítás célja, hogy a szerződés szerint járó állásdíj és pótdíj minden esetben kiszámlázásra kerüljön, és az alvállalkozói számlák ellenőrzése egységes legyen.'],
      ['Állásdíj számlázása', 'A fuvarszervező minden lerakodás után ellenőrzi a telematikai várakozási időt. Ha az meghaladja a vevő szerződésében rögzített díjmentes időt, az állásdíjat a fuvardíjjal egy számlán, külön soron kell kiszámlázni. Telematikai adat hiányában a fuvarokmány aláírt bejegyzése az irányadó.'],
      ['Alvállalkozói számlák ellenőrzése', 'Az alvállalkozói számlát a kifizetés előtt össze kell vetni a megbízásban rögzített díjjal és a szerződésben engedélyezett pótdíjakkal. Eltérés vagy ismételt számla esetén a kifizetést fel kell függeszteni, és az eltérést a pénzügyi vezetőnek jelezni kell.'],
    ]),
  ];
}

/** All demo documents as searchable sections. Deterministic: same tables → same documents. */
export function demoDocuments(tables: Tables): Section[] {
  const org = String(tables.organizations?.[0]?.name ?? 'Fuvarozó').replace(/\s*\(.*\)$/, '');
  const tariff = new Map((tables.tariffs ?? []).map((t) => [String(t.party_id), t]));
  const out: Section[] = [];
  for (const c of tables.customers ?? []) { const t = tariff.get(String(c.id)); if (t) out.push(...customerContract(org, c, t)); }
  for (const s of tables.subcontractors ?? []) { const t = tariff.get(String(s.id)); if (t) out.push(...subcontractorContract(org, s, t)); }
  out.push(...generalDocs(org));
  return out;
}

export function documentList(sections: Section[]): DocumentInfo[] {
  const by = new Map<string, Section[]>();
  for (const s of sections) by.set(s.document_id, [...(by.get(s.document_id) ?? []), s]);
  return [...by].map(([id, ss]) => ({ id, title: ss[0].document_title, kind: ss[0].document_kind, partner_id: ss[0].partner_id, partner: ss[0].partner, valid_from: VALID_FROM, pages: Math.max(...ss.map((s) => s.page)), sections: ss.length }));
}
