// Galambos Intelligence: import (demo exports or uploaded files) + rule analysis, returned as one JSON payload.
import Anthropic from '@anthropic-ai/sdk';
import { isAuthed } from '../../../../lib/auth';
import { buildConsole } from '../../../../lib/gi/service';
import { aiSuggester } from '../../../../lib/gi/import/ai-suggest';

export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_FILE = 15 * 1024 * 1024;
const MAX_FILES = 8;

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });
  const form = await req.formData();
  const mode = String(form.get('mode') ?? 'demo-files');
  if (!['generator', 'demo-files', 'upload'].includes(mode)) return Response.json({ error: 'Ismeretlen mód.' }, { status: 400 });

  const files: { name: string; data: Buffer }[] = [];
  if (mode === 'upload') {
    const list = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    if (!list.length) return Response.json({ error: 'Nincs feltöltött fájl.' }, { status: 400 });
    if (list.length > MAX_FILES) return Response.json({ error: `Legfeljebb ${MAX_FILES} fájl tölthető fel egyszerre.` }, { status: 413 });
    for (const f of list) {
      if (f.size > MAX_FILE) return Response.json({ error: `${f.name}: legfeljebb 15 MB lehet.` }, { status: 413 });
      if (!/\.(csv|txt|xlsx)$/i.test(f.name)) return Response.json({ error: `${f.name}: CSV vagy XLSX fájlt várunk.` }, { status: 415 });
      files.push({ name: f.name, data: Buffer.from(await f.arrayBuffer()) });
    }
  }

  // AI only suggests column mappings for unknown headers, and only when a key is configured.
  const suggest = process.env.ANTHROPIC_API_KEY && mode === 'upload' ? aiSuggester(new Anthropic()) : undefined;
  try {
    const payload = await buildConsole({ mode: mode as 'generator' | 'demo-files' | 'upload', files, suggest });
    return Response.json(payload);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
