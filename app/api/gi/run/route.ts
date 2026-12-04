// Galambos Intelligence: import (demo exports or uploaded files) + rule analysis, returned as one JSON payload.
import { isAuthed } from '../../../../lib/auth';
import { buildConsole, type ConfirmedSource, type RunEvent } from '../../../../lib/gi/service';
import { readUploads } from '../upload';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });
  const form = await req.formData();
  const mode = String(form.get('mode') ?? 'demo-files');
  if (!['generator', 'demo-files', 'upload'].includes(mode)) return Response.json({ error: 'Ismeretlen mód.' }, { status: 400 });

  const files: { name: string; data: Buffer }[] = [];
  let confirmed: Record<string, ConfirmedSource> | undefined;
  if (mode === 'upload') {
    const read = await readUploads(form);
    if ('error' in read) return Response.json({ error: read.error }, { status: read.status });
    files.push(...read.files);
    // An uploaded file is imported only with a mapping the user confirmed on the review screen (no AI at this step).
    try {
      confirmed = JSON.parse(String(form.get('confirmed') ?? ''));
    } catch {
      return Response.json({ error: 'Hiányzik a jóváhagyott oszlophozzárendelés: előbb nézd át a javaslatot.' }, { status: 400 });
    }
    if (!confirmed || typeof confirmed !== 'object' || Array.isArray(confirmed)) return Response.json({ error: 'Hiányzik a jóváhagyott oszlophozzárendelés: előbb nézd át a javaslatot.' }, { status: 400 });
  }

  // NDJSON stream: the console lights up each stage as the server actually finishes it.
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: RunEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
      try {
        await buildConsole({ mode: mode as 'generator' | 'demo-files' | 'upload', files, confirmed, onEvent: send });
      } catch (err) {
        send({ t: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
