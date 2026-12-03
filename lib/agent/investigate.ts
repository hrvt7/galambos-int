// AI step 3: investigate one unexplained difference with read-only tools, at most MAX_STEPS tool calls.
// The agent proposes a root cause with cited evidence. Code verifies every citation; it never changes numbers.
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { DEFAULT_MODEL, type MessagesClient } from '../ai/extract';
import type { Finding } from '../types';
import { knownEvidenceIds, runTool, TOOL_SCHEMAS, toolDefinitions, type DataSource, type ToolName } from './tools';

export const MAX_STEPS = 8;

export const AgentConclusion = z.object({
  rootCause: z
    .enum(['stocktake_correction', 'unrecorded_movement', 'customer_booking_error', 'physical_loss', 'undetermined'])
    .describe('stocktake_correction = nálunk leltárkorrekció történt, amiről az ügyfél nem tud'),
  explanation: z.string().min(10).max(1200).describe('2–4 mondat magyarul, a hivatkozott bizonylatokkal'),
  evidenceIds: z.array(z.string()).min(1).describe('Csak olyan mozgás-azonosító vagy bizonylatszám, amit eszközből kaptál'),
  confidence: z.number().min(0).max(1),
  suggestedAction: z.string().max(400).describe('Mit tegyen az ember: pl. leltárjegyzőkönyv küldése az ügyfélnek'),
});
export type AgentConclusion = z.infer<typeof AgentConclusion>;

const SUBMIT: Anthropic.Tool = {
  name: 'submit_conclusion',
  description: 'A vizsgálat lezárása: gyökérok, magyarázat, bizonyítékok.',
  input_schema: (() => {
    const { $schema: _s, ...rest } = z.toJSONSchema(AgentConclusion) as Record<string, unknown>;
    return rest as Anthropic.Tool['input_schema'];
  })(),
};

export interface AgentStep {
  seq: number;
  tool: string;
  input: unknown;
  outputSummary: string;
}

export interface Investigation {
  finding: Finding;
  conclusion: AgentConclusion | null;
  rejectedEvidence: string[];
  steps: AgentStep[];
  usage: { inputTokens: number; outputTokens: number; calls: number };
  stoppedBecause: 'concluded' | 'step_limit' | 'invalid_conclusion';
}

const summarize = (out: unknown) => {
  const o = out as { total?: number; rows?: unknown[]; error?: string; balance?: number; ours?: unknown[]; customer?: unknown[] };
  if (o?.error) return o.error;
  if (typeof o?.total === 'number') return `${o.total} sor`;
  if (typeof o?.balance === 'number') return `egyenleg: ${o.balance}`;
  if (o?.ours) return `nálunk ${o.ours.length} sor, ügyfélnél ${o.customer?.length ?? 0} sor`;
  return 'ok';
};

export async function investigate(opts: {
  client: MessagesClient;
  ds: DataSource;
  finding: Finding;
  periodFrom: string;
  periodTo: string;
  model?: string;
  onStep?: (s: AgentStep) => void;
}): Promise<Investigation> {
  const { client, ds, finding, periodFrom, periodTo, model = DEFAULT_MODEL, onStep } = opts;
  const known = knownEvidenceIds(ds);
  const steps: AgentStep[] = [];
  const usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
  const seen = new Set<string>(); // ids the agent actually received from tools

  const system = `Egy logisztikai cég göngyöleg-egyeztető rendszerében nyomozó agent vagy.
Egy olyan egyenlegeltérést kapsz, amit a determinisztikus szabályok nem magyaráztak meg.
Az eltérés előjele: pozitív = az ügyfél szerint több göngyöleg van nálunk, mint a mi főkönyvünk szerint.
Csak a kapott eszközökkel dolgozz, legfeljebb ${MAX_STEPS} hívással. Számot ne számolj ki fejben; ha egyenleg kell, kérd le get_ledger-rel.
Csak olyan azonosítót vagy bizonylatszámot idézz, amit eszköztől kaptál. Ha nem tudod megállapítani az okot, rootCause = "undetermined".
A végén kötelezően hívd meg a submit_conclusion eszközt.`;

  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: `Megmagyarázatlan eltérés: ${finding.typeCode}, ${finding.qty > 0 ? '+' : ''}${finding.qty} db (${finding.amountEur} €).
Időszak: ${periodFrom} – ${periodTo}. Ügyfél: ${ds.customerId}.
A szabálymotor megjegyzése: ${finding.note}`,
    },
  ];
  const tools = [...toolDefinitions(), SUBMIT];
  let toolCalls = 0;

  while (true) {
    const res = await client.messages.create({ model, max_tokens: 4000, system, tools, tool_choice: { type: 'auto' }, messages });
    usage.calls++;
    usage.inputTokens += res.usage.input_tokens;
    usage.outputTokens += res.usage.output_tokens;
    messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] });

    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const submit = uses.find((u) => u.name === SUBMIT.name);
    if (submit) {
      const parsed = AgentConclusion.safeParse(submit.input);
      if (!parsed.success) return { finding, conclusion: null, rejectedEvidence: [], steps, usage, stoppedBecause: 'invalid_conclusion' };
      // Citation check: must exist in the data AND must have been returned to the agent by a tool.
      const rejected = parsed.data.evidenceIds.filter((id) => !known.has(id) || !seen.has(id));
      const evidenceIds = parsed.data.evidenceIds.filter((id) => !rejected.includes(id));
      const conclusion = evidenceIds.length ? { ...parsed.data, evidenceIds } : { ...parsed.data, evidenceIds, rootCause: 'undetermined' as const, confidence: 0 };
      steps.push({ seq: steps.length + 1, tool: SUBMIT.name, input: submit.input, outputSummary: rejected.length ? `${rejected.length} hivatkozás elutasítva` : 'lezárva' });
      onStep?.(steps.at(-1)!);
      return { finding, conclusion, rejectedEvidence: rejected, steps, usage, stoppedBecause: 'concluded' };
    }

    if (uses.length === 0) {
      messages.push({ role: 'user', content: 'Folytasd az eszközökkel, vagy zárd le a submit_conclusion hívással.' });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      toolCalls++;
      const isKnownTool = u.name in TOOL_SCHEMAS;
      const out = toolCalls > MAX_STEPS
        ? { error: 'Elérted a lépéskorlátot. Zárd le most a submit_conclusion hívással.' }
        : isKnownTool
          ? runTool(ds, u.name as ToolName, u.input)
          : { error: `Ismeretlen eszköz: ${u.name}` };
      const text = JSON.stringify(out);
      for (const id of known) if (text.includes(`"${id}"`)) seen.add(id);
      const step = { seq: steps.length + 1, tool: u.name, input: u.input, outputSummary: summarize(out) };
      steps.push(step);
      onStep?.(step);
      results.push({ type: 'tool_result', tool_use_id: u.id, content: text });
    }
    messages.push({ role: 'user', content: results });
    if (toolCalls > MAX_STEPS + 2) return { finding, conclusion: null, rejectedEvidence: [], steps, usage, stoppedBecause: 'step_limit' };
  }
}
