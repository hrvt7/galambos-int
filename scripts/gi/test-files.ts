// Builds the downloadable test packs (what a customer would export from their systems) with an answer key and README.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { AS_OF, generateGi } from '../../lib/gi/generator';
import { hardDataset } from '../../lib/gi/hard';
import { messyExports } from '../../lib/gi/messy';
import { hostileExports } from '../../lib/gi/hostile';
import { importFiles } from '../../lib/gi/service';
import { runRules } from '../../lib/gi/rules';

const root = 'data/gi-tesztcsomagok';
rmSync(root, { recursive: true, force: true });
const hd = hardDataset('hard-test-1', { masterChanges: false });
const key = ['kod;kategoria;tipus;elvart;hivatkozas;megjegyzes', ...hd.cases.map((k) => [k.code, k.category, k.kind === 'trap' ? 'CSAPDA' : 'HIBA', k.type ?? 'nincs riasztás', k.ref_id, k.note].join(';'))].join('\n');
const messy = async (tables: Record<string, Record<string, unknown>[]>) => {
  const f = await messyExports({ tables: tables as never, groundTruth: [], noise: [] });
  return (['megbizasok.csv', 'telematika.csv', 'dokumentumok.csv', 'szamlak.xlsx', 'koltsegek.csv', 'raktar.csv'] as const).map((n) => ({ name: n, data: typeof f[n] === 'string' ? Buffer.from(f[n] as string, 'utf8') : (f[n] as Buffer) }));
};
// what the console will show after uploading the pack (no AI: dictionary only)
async function expected(files: { name: string; data: Buffer }[]) {
  const base = generateGi().tables;
  const MASTER = ['organizations', 'data_sources', 'fx_rates', 'customers', 'subcontractors', 'suppliers', 'locations', 'vehicles', 'tariffs'];
  const imp = await importFiles(files);
  const tables = { ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, MASTER.includes(k) ? v : []])), ...Object.fromEntries(Object.entries(imp.tables).filter(([, v]) => v.length)) };
  const res = runRules(tables, { asOf: AS_OF });
  return { anomalies: res.anomalies.length, failed: imp.reports.filter((r) => r.missingRequired.length).map((r) => r.file), rows: imp.reports.reduce((s, r) => s + r.stats.rows, 0) };
}
// exact check against the answer key for the packs built from the hard dataset
const { report } = await import('./hard-test');
async function check(files: { name: string; data: Buffer }[]) {
  const base = generateGi().tables;
  const MASTER = ['organizations', 'data_sources', 'fx_rates', 'customers', 'subcontractors', 'suppliers', 'locations', 'vehicles', 'tariffs'];
  const imp = await importFiles(files);
  const tables = { ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, MASTER.includes(k) ? v : []])), ...imp.tables };
  const rep = report(runRules(tables, { asOf: AS_OF }).anomalies, hd);
  return `alap ${rep.baseRecall}/148 · trükkös ${rep.rows.filter((r) => r.ok).length}/${rep.rows.length} · téves riasztás ${rep.fps.length}`;
}
const packs: { dir: string; title: string; files: { name: string; data: Buffer }[]; readme: (e: Awaited<ReturnType<typeof expected>>) => string; withKey: boolean }[] = [
  { dir: '1_alap_demo', title: 'Alap demó', withKey: false, files: await messy(generateGi().tables),
    readme: (e) => `Hat export egy kitalált fuvarozótól (Nordvia Logisztika Kft., szintetikus adat), ahogy a rendszerek kiadják:\n- megbizasok.csv – fuvarszervező, pontosvesszős, magyar fejléc, tizedesvessző\n- telematika.csv – GPS-portál, német fejléc, helyi idő\n- dokumentumok.csv – CMR/POD archívum, tabulátoros\n- szamlak.xlsx – számlázó, tételes Excel\n- koltsegek.csv – üzemanyagkártya, útdíj, sofőr, szerviz\n- raktar.csv – raktár- és göngyölegmozgások\nBenne szándékosan hibás és duplikált sorok vannak.\n\nVárt eredmény feltöltés után: ${e.anomalies} eltérés (a beültetett 148 hiba megtalálva, téves riasztás nélkül). Ugyanez, mint a „Demó exportok elemzése” gombnál.` },
  { dir: '2_nehez_teszt', title: 'Nehéz teszt', withKey: true, files: await messy(hd.tables),
    readme: (e) => `Ugyanaz a hat export, de 37 új, a fuvarozói gyakorlatból vett trükkös esettel: 32 rejtett hiba és 5 csapda (gyanúsnak látszó, de rendben lévő eset). Ilyenek például: újragépelt duplikált számla 1 cent eltéréssel, gyűjtőszámla, pótszámla, devizaváltásba bújt túlszámlázás, GPS-kiesés, elgépelt fuvarszám, helyesbítő számla.\nA megoldókulcs a megoldokulcs.csv-ben van (kód, kategória, hivatkozás – ezekre lehet keresni az Eltérések fülön).\n\nVárt eredmény: ${e.anomalies} eltérés (148 alap + 32 új), az 5 csapdánál nincs riasztás.` },
  { dir: '3_ellenseges_formatum', title: 'Ellenséges formátum', withKey: true, files: await hostileExports(hd.tables, 'v1'),
    readme: (e) => `A nehéz teszt adatai más rendszerek exportjaiként:\n- koltseg_export.csv – Windows-1250, eltérő költségnem-nevek (tankolás, bérköltség)\n- wms_mozgasok.csv – vesszős, UTC időbélyeg, más mozgásnem-nevek\n- TMS_export_2026H2.csv – Windows-1250 kódolás, rövidített fejlécek (Megb.sz., Alváll. díj), német számformátum (1.234,56)\n- fleet_events_utc.csv – angol telematika, UTC időbélyeg\n- archivum.csv – vesszős, többsoros megjegyzések, „X” = aláírva\n- szamlalista.xlsx – címsorok és üres sor a fejléc fölött, valódi dátum- és számcellák\n\nVárt eredmény: ${e.anomalies} eltérés, mind a hat fájl AI nélkül, a szótárból betöltődik.` },
  { dir: '4_ismeretlen_formatum_AI', title: 'Ismeretlen formátum (AI)', withKey: true, files: await hostileExports(hd.tables, 'v2'),
    readme: (e) => `Olyan formátum, amit a rendszer szótára nem ismer:\n- zakazky_export.csv – szlovák fejlécek (Číslo zákazky, Cena dopravcu…)\n- telematika_kody.csv – szlovák fejlécek, kódolt események (ARR_PU, UNLOAD_BEG…)\n- archivum.csv, szamlalista.xlsx, koltseg_export.csv, wms_mozgasok.csv – mint a 3. csomagban\n\nAI nélkül két fájl megáll (${e.failed.join(', ')}), és kézi oszlop-hozzárendelést kér.\nAz éles oldalon (galambos-int.vercel.app/gi) a feltöltésnél az AI javasolja az oszlopokat és az eseménykódokat; az Adatbetöltés fülön „AI-javaslat” címkével látszanak.\nVárt eredmény az AI-jal: ${hd.groundTruth.length} eltérés, ugyanaz, mint a 2. és 3. csomagnál.` },
];
for (const p of packs) {
  const dir = `${root}/${p.dir}`;
  mkdirSync(dir, { recursive: true });
  for (const f of p.files) writeFileSync(`${dir}/${f.name}`, f.data);
  if (p.withKey) writeFileSync(`${dir}/megoldokulcs.csv`, key);
  const e = await expected(p.files);
  writeFileSync(`${dir}/OLVASS_EL.txt`, `GALAMBOS INTELLIGENCE – ${p.title}\nSzintetikus tesztadat, kitalált cégek. Feltöltés: galambos-int.vercel.app/gi → „Saját exportok feltöltése” → mind a ${p.files.length} adatfájlt egyszerre jelöld ki (a megoldókulcsot és ezt a fájlt ne).\n\n${p.readme(e)}\n`);
  console.log(p.dir, p.files.map((f) => `${f.name} ${(f.data.length / 1024).toFixed(0)}KB`).join(', '), '→', e, p.withKey ? await check(p.files) : '');
}
