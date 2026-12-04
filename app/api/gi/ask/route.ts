// Management assistant endpoint: streams the tool steps and the verified answer as NDJSON.
import Anthropic from '@anthropic-ai/sdk';
import { isAuthed } from '../../../../lib/auth';
import { demoContext, runTool } from '../../../../lib/gi/assistant/tools';
import { ask, type AssistantEvent } from '../../../../lib/gi/assistant/assistant';
import { DEFAULT_MODEL, type MessagesClient } from '../../../../lib/ai/extract';
import { traceQuestion } from '../../../../lib/gi/observability/langfuse';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** Local UI check without a key only (never in production): overview → answer with its numbers. */
function fakeAssistant(): MessagesClient {
  let n = 0;
  return {
    messages: {
      create: async () => {
        await new Promise((r) => setTimeout(r, 500));
        n++;
        const o = runTool(demoContext(), 'get_overview', {}) as { recoverable_eur: number; anomalies: number };
        const block = n % 2 === 1
          ? { type: 'tool_use', id: `f${n}`, name: 'get_overview', input: {} }
          : { type: 'tool_use', id: `f${n}`, name: 'submit_answer', input: { answer: `[SZIMULÁLT MODELL] ${o.anomalies} eltérésből ${Math.round(o.recoverable_eur)} € biztosan visszanyerhető.`, cited: [] } };
        return { content: [block], usage: { input_tokens: 0, output_tokens: 0 } } as never;
      },
    },
  };
}

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { question?: string; dataset?: string; history?: { q: string; a: string }[] };
  // The assistant only knows the demo dataset. Answering about an uploaded dataset from demo data would be wrong, so the
  // caller has to state which dataset it is asking about; anything else is refused here, not just hidden in the UI.
  if (body.dataset !== 'demo') return Response.json({ error: 'Az asszisztens jelenleg csak a demó adatkészleten érhető el; feltöltött adatról nem tud válaszolni.' }, { status: 409 });
  const question = String(body.question ?? '').trim().slice(0, 600);
  if (!question) return Response.json({ error: 'Üres kérdés.' }, { status: 400 });
  const fake = process.env.DEMO_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
  if (!fake && !process.env.ANTHROPIC_API_KEY) return Response.json({ error: 'Hiányzik az ANTHROPIC_API_KEY.' }, { status: 500 });
  const history = (body.history ?? []).slice(-4).map((h) => ({ q: String(h.q).slice(0, 600), a: String(h.a).slice(0, 2000) }));

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AssistantEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
      try {
        const client = fake ? fakeAssistant() : new Anthropic();
        await traceQuestion({ question, dataset: 'demo', model: DEFAULT_MODEL }, (trace) => ask({ client, ctx: demoContext(), question, history, onEvent: send, trace }));
      } catch (err) {
        send({ t: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
