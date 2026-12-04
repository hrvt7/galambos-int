// Runs the HARD test (A: tricky cases in known formats) and prints an honest per-case report.
import { writeFileSync, mkdirSync } from 'node:fs';
import { AS_OF } from '../../lib/gi/generator';
import { hardDataset } from '../../lib/gi/hard';
import { messyExports } from '../../lib/gi/messy';
import { importFiles } from '../../lib/gi/service';
import { runRules, type Anomaly } from '../../lib/gi/rules';
import { evaluate } from '../../lib/gi/eval';

export function report(anoms: Anomaly[], hd: ReturnType<typeof hardDataset>) {
  const has = (type: string, ref: string) => anoms.some((a) => a.type === type && a.ref_id === ref);
  const anyOn = (ref: string) => anoms.filter((a) => a.ref_id === ref || a.order_id === ref);
  const rows = hd.cases.map((k) => {
    if (k.kind === 'trap') {
      const hits = anyOn(k.ref_id);
      return { ...k, ok: hits.length === 0, how: hits.length ? `TÉVES RIASZTÁS: ${hits.map((h) => h.type).join(', ')}` : 'helyesen csendben maradt' };
    }
    if (has(k.type!, k.ref_id)) return { ...k, ok: true, how: 'megtalálta' };
    const alt = (k.alsoAccept ?? []).find((t) => has(t, k.ref_id));
    if (alt) return { ...k, ok: true, how: `megtalálta, más címkével (${alt})` };
    return { ...k, ok: false, how: 'NEM találta meg' };
  });
  const baseEval = evaluate(anoms.filter(() => true), hd.base.groundTruth);
  const hardGt = hd.groundTruth.slice(hd.base.groundTruth.length);
  const known = new Set(hd.groundTruth.map((g) => `${g.type}|${g.ref_id}`));
  const altOk = new Set(hd.cases.flatMap((k) => (k.alsoAccept ?? []).map((t) => `${t}|${k.ref_id}`)));
  const fps = anoms.filter((a) => !known.has(`${a.type}|${a.ref_id}`) && !altOk.has(`${a.type}|${a.ref_id}`));
  return { rows, baseRecall: baseEval.byType.reduce((s, t) => s + t.truePositives, 0), baseTotal: hd.base.groundTruth.length, hardGt: hardGt.length, fps };
}

function print(title: string, rep: ReturnType<typeof report>) {
  const an = rep.rows.filter((r) => r.kind === 'anomaly'), tr = rep.rows.filter((r) => r.kind === 'trap');
  console.log(`\n=== ${title} ===`);
  console.log(`Alap 148 hiba: ${rep.baseRecall}/${rep.baseTotal}`);
  console.log(`Új trükkös hibák: ${an.filter((r) => r.ok).length}/${an.length} · csapdák: ${tr.filter((r) => r.ok).length}/${tr.length} helyes · összes téves riasztás: ${rep.fps.length}`);
  const byCat = new Map<string, typeof rep.rows>();
  for (const r of rep.rows) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r]);
  for (const [cat, rs] of byCat) console.log(` ${rs.every((x) => x.ok) ? '✓' : rs.some((x) => x.ok) ? '◐' : '✗'} ${cat}: ${rs.filter((x) => x.ok).length}/${rs.length}  ${[...new Set(rs.filter((x) => !x.ok).map((x) => x.how))].join('; ')}`);
  if (rep.fps.length) console.log(' Téves riasztások:', rep.fps.slice(0, 8).map((a) => `${a.type}:${a.ref_id}`).join(', '));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const hd = hardDataset();
  // A1: rules on the tables directly (no import in between)
  const direct = runRules(hd.tables, { asOf: AS_OF }).anomalies;
  print('A1 – trükkös esetek, közvetlenül a szabályokon', report(direct, hd));
  // A2: the same data through the known messy exports and the import pipeline
  const files = await messyExports({ tables: hd.tables as never, groundTruth: hd.groundTruth, noise: [] });
  const names = ['megbizasok.csv', 'telematika.csv', 'dokumentumok.csv', 'szamlak.xlsx'] as const;
  const imp = await importFiles(names.map((n) => ({ name: n, data: typeof files[n] === 'string' ? Buffer.from(files[n] as string) : (files[n] as Buffer) })));
  const viaImport = runRules({ ...hd.tables, ...imp.tables }, { asOf: AS_OF }).anomalies;
  print('A2 – ugyanez a megszokott csúnya exportokon át', report(viaImport, hd));

  mkdirSync('data/gi-hard', { recursive: true });
  writeFileSync('data/gi-hard/megoldokulcs.csv', ['kod;kategoria;tipus;elvart;hivatkozas;megjegyzes', ...hd.cases.map((k) => [k.code, k.category, k.kind === 'trap' ? 'CSAPDA' : 'HIBA', k.type ?? 'nincs riasztás', k.ref_id, k.note].join(';'))].join('\n'));
}
