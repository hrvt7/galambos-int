// Runs Module D on the synthetic dataset and prints the measurement.
import { AS_OF, generateGi } from '../../lib/gi/generator';
import { runRules } from '../../lib/gi/rules';
import { evaluate } from '../../lib/gi/eval';

const t0 = performance.now();
const ds = generateGi();
const t1 = performance.now();
const res = runRules(ds.tables, { asOf: AS_OF });
const t2 = performance.now();
const ev = evaluate(res.anomalies, ds.groundTruth, ds.noise);

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log(`Generálás ${Math.round(t1 - t0)} ms · szabályok ${Math.round(t2 - t1)} ms · ${res.rule_version}\n`);
console.log('típus'.padEnd(28), 'várt', 'talált', 'TP', 'precision', 'recall');
for (const s of ev.byType) {
  console.log(s.type.padEnd(28), String(s.expected).padStart(4), String(s.found).padStart(6), String(s.truePositives).padStart(3), pct(s.precision).padStart(9), pct(s.recall).padStart(7));
  if (s.falsePositives.length) console.log('   FP:', s.falsePositives.slice(0, 8).join(', '));
  if (s.missed.length) console.log('   MISS:', s.missed.slice(0, 8).join(', '));
}
console.log(`\nÖsszesen: ${ev.total.truePositives}/${ev.total.expected} megtalálva, ${ev.total.found - ev.total.truePositives} téves riasztás · precision ${pct(ev.total.precision)} · recall ${pct(ev.total.recall)}`);
console.log(`Zaj (jogos, hasonló esetek) tévesen jelölve: ${ev.noiseFlagged.length}`, ev.noiseFlagged.slice(0, 5));
const exposure = res.anomalies.reduce((a, x) => a + x.exposure_eur, 0);
console.log(`\nÖsszes kitettség: ${exposure.toLocaleString('hu-HU', { maximumFractionDigits: 0 })} €`);
console.log('\nTop 10 prioritás:');
for (const a of res.anomalies.slice(0, 10)) console.log(` ${a.severity.padEnd(6)} ${String(a.priority).padStart(9)}  ${a.title}`);
console.log('\nMintázatok:');
for (const i of res.insights) console.log(` • ${i.title}: ${i.detail} (${i.exposure_eur} €)`);
