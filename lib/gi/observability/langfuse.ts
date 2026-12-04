// Optional Langfuse tracing for the management assistant (EU cloud by default, or a self-hosted LANGFUSE_BASE_URL).
// Off unless LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set: without keys nothing is initialised and nothing leaves
// the server. One question = one trace: every model call is a generation with its token usage, every tool call a tool
// observation, and the number/citation guard result is attached to the root.
import { NodeSDK } from '@opentelemetry/sdk-node';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { propagateAttributes, startActiveObservation, type LangfuseSpan } from '@langfuse/tracing';
import type { AskTrace } from '../assistant/assistant';

export const tracingEnabled = () => !!(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY);

let processor: LangfuseSpanProcessor | null = null;
function init() {
  if (processor) return processor;
  processor = new LangfuseSpanProcessor();
  new NodeSDK({ spanProcessors: [processor] }).start();
  return processor;
}

const MAX_IO = 6000;
/** Keeps payloads small; tool outputs can be long tables. */
const clip = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > MAX_IO ? `${s.slice(0, MAX_IO)}… [${s.length} karakter]` : v;
};

export interface AskSummary {
  answer: string;
  cited: string[];
  rejected: string[];
  unverified: string[];
  steps: number;
  usage: { input: number; output: number };
}

/** Runs one assistant question inside a trace. Without keys it just runs `fn` with no tracer. */
export async function traceQuestion<T extends AskSummary>(meta: { question: string; dataset: string; model: string }, fn: (trace?: AskTrace) => Promise<T>): Promise<T> {
  if (!tracingEnabled()) return fn();
  const proc = init();
  try {
    return await propagateAttributes({ tags: ['gi-assistant', `dataset:${meta.dataset}`] }, () =>
      startActiveObservation('assistant-question', async (root: LangfuseSpan) => {
        root.update({ input: meta.question, metadata: { dataset: meta.dataset, model: meta.model } });
        const trace: AskTrace = {
          llm: async (info, call) => {
            const gen = root.startObservation(`model-call-${info.turn}`, { model: info.model, input: clip(info.lastMessage) }, { asType: 'generation' });
            try {
              const res = await call();
              gen.update({ output: clip(res.content), usageDetails: { input: res.usage.input_tokens, output: res.usage.output_tokens } });
              return res;
            } catch (e) {
              gen.update({ level: 'ERROR', statusMessage: e instanceof Error ? e.message : String(e) });
              throw e;
            } finally {
              gen.end();
            }
          },
          tool: (name, input, run) => {
            const obs = root.startObservation(name, { input }, { asType: 'tool' });
            try {
              const out = run();
              const failed = !!(out && typeof out === 'object' && 'error' in out);
              obs.update({ output: clip(out), ...(failed ? { level: 'WARNING' as const, statusMessage: String((out as { error: unknown }).error) } : {}) });
              return out;
            } finally {
              obs.end();
            }
          },
          guard: (info) => {
            root.startObservation('answer-check', { input: { unverified_numbers: info.unverified, rejected_citations: info.rejected }, output: info.sentBack ? 'visszaküldve javításra' : 'elfogadva', level: info.unverified.length || info.rejected.length ? 'WARNING' : 'DEFAULT' }, { asType: 'guardrail' }).end();
          },
        };
        const res = await fn(trace);
        const verified = res.answer !== '' && res.unverified.length === 0 && res.rejected.length === 0;
        root.update({
          output: res.answer,
          level: verified ? 'DEFAULT' : 'WARNING',
          metadata: { verified, unverified_numbers: res.unverified, rejected_citations: res.rejected, cited: res.cited, tool_steps: res.steps, input_tokens: res.usage.input, output_tokens: res.usage.output },
        });
        return res;
      }),
    );
  } finally {
    // Serverless: the function may freeze right after the response, so send the spans now. Tracing must never break an answer.
    await proc.forceFlush().catch(() => {});
  }
}
