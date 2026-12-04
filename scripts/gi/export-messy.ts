// Writes the demo export files (what a real customer would hand over) to data/gi-demo/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { generateGi } from '../../lib/gi/generator';
import { messyExports } from '../../lib/gi/messy';

const dir = 'data/gi-demo';
mkdirSync(dir, { recursive: true });
const f = await messyExports(generateGi());
for (const [name, data] of Object.entries(f)) if (name !== 'injected') writeFileSync(`${dir}/${name}`, data as string | Buffer);
console.log(`Kész: ${dir}/ (beinjektálva: ${f.injected.duplicateRows} duplikált és ${f.injected.brokenRows} hibás sor)`);
