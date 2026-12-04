// Asks the management assistant real questions with the live model and prints the verified answers.
import Anthropic from '@anthropic-ai/sdk';
import { demoContext } from '../../lib/gi/assistant/tools';
import { ask } from '../../lib/gi/assistant/assistant';

const qs = process.argv.slice(2).length ? process.argv.slice(2) : [
  'Mennyi pénzt tudunk visszaszerezni, és hol kezdjük?',
  'Mennyit veszítünk az S07 alvállalkozón, és mit tegyünk vele?',
  'Melyik ügyfélen a legkisebb a fedezet?',
  'Mi történt az ORD-2026-00728 fuvarral?',
];
const client = new Anthropic();
for (const q of qs) {
  const t0 = Date.now();
  const steps: string[] = [];
  const r = await ask({ client, ctx: demoContext(), question: q, onEvent: (e) => { if (e.t === 'step') steps.push(`${e.tool}(${JSON.stringify(e.input)}) → ${e.summary}`); } });
  console.log(`\n### ${q}\n${steps.map((s) => '  · ' + s).join('\n')}\n\n${r.answer}\n\n[hivatkozás: ${r.cited.join(', ') || '–'} | elutasítva: ${r.rejected.join(', ') || '–'} | ellenőrizetlen szám: ${r.unverified.join(', ') || 'nincs'} | ${((Date.now() - t0) / 1000).toFixed(1)} mp, ${r.usage.input + r.usage.output} token]`);
}
