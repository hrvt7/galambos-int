// Galambos Intelligence: import (demo exports or uploaded files) + rule analysis, returned as one JSON payload.
import Anthropic from '@anthropic-ai/sdk';
import { isAuthed } from '../../../../lib/auth';
import { buildConsole, type RunEvent } from '../../../../lib/gi/service';
import { aiSuggester, aiValueSuggester } from '../../../../lib/gi/import/ai-suggest';

export const runtime = 'nodejs';
export const maxDuration = 120;

// The hosting platform rejects request bodies above ~4.5 MB before this code runs, so the limit is on the whole upload.
const MAX_TOTAL = 4 * 1024 * 1024;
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
    if (list.reduce((s, f) => s + f.size, 0) > MAX_TOTAL) return Response.json({ error: 'A feltöltött fájlok együtt legfeljebb 4 MB-ot tehetnek ki. Töltsd fel kevesebb fájllal vagy rövidebb időszakkal.' }, { status: 413 });
    for (const f of list) {
      if (!/\.(csv|txt|xlsx)$/i.test(f.name)) return Response.json({ error: `${f.name}: CSV vagy XLSX fájlt várunk.` }, { status: 415 });
      files.push({ name: f.name, data: Buffer.from(await f.arrayBuffer()) });
    }
  }

  // AI only suggests column mappings for unknown headers, and only when a key is configured.
  const ai = process.env.ANTHROPIC_API_KEY && mode === 'upload' ? new Anthropic() : null;
  const suggest = ai ? aiSuggester(ai) : undefined;
  const suggestValues = ai ? aiValueSuggester(ai) : undefined;
  // NDJSON stream: the console lights up each stage as the server actually finishes it.
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: RunEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
      try {
        await buildConsole({ mode: mode as 'generator' | 'demo-files' | 'upload', files, suggest, suggestValues, onEvent: send });
      } catch (err) {
        send({ t: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
