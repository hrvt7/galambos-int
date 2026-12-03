// Runs the whole pipeline and streams NDJSON events to the browser as they happen.
import Anthropic from '@anthropic-ai/sdk';
import { isAuthed } from '../../../lib/auth';
import { fakeClient } from '../../../lib/ai/fake';
import { runPipeline, type RunEvent } from '../../../lib/pipeline';
import { CUSTOMERS } from '../../../lib/masterdata';
import { generate } from '../../../scripts/generate';
import { renderStatementXlsx, xlsxToText } from '../../../scripts/render/xlsx';

export const runtime = 'nodejs';
export const maxDuration = 300;

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });

  const useFake = process.env.DEMO_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
  if (!useFake && !process.env.ANTHROPIC_API_KEY) return Response.json({ error: 'Hiányzik az ANTHROPIC_API_KEY.' }, { status: 500 });

  const form = await req.formData();
  const file = form.get('file');
  let buf: Buffer;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return Response.json({ error: 'A fájl legfeljebb 5 MB lehet.' }, { status: 413 });
    if (!/\.xlsx$/i.test(file.name)) return Response.json({ error: 'Egyelőre XLSX-kimutatást fogadunk.' }, { status: 415 });
    buf = Buffer.from(await file.arrayBuffer());
  } else {
    buf = await renderStatementXlsx(generate().statement, CUSTOMERS[0].name); // "use the sample" button
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: RunEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'));
      try {
        const text = await xlsxToText(buf);
        await runPipeline({ client: useFake ? fakeClient() : new Anthropic(), input: { kind: 'text', text }, emit });
      } catch (err) {
        emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-fake-ai': useFake ? '1' : '0' } });
}
