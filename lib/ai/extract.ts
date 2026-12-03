// AI step 1: read a customer statement (XLSX text or PDF) into a fixed schema.
// The model only transcribes. Every number is then checked by code; nothing is computed by the model.
import type Anthropic from '@anthropic-ai/sdk';
import type { Statement } from '../types';
import { ExtractedStatement, toInputSchema } from './schemas';

export const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5';

/** The slice of the Anthropic client we use; lets tests pass a fake. */
export interface MessagesClient {
  messages: { create: (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Pick<Anthropic.Message, 'content' | 'usage'>> };
}

export type ExtractionInput =
  | { kind: 'text'; text: string } // XLSX rendered to text by xlsxToText
  | { kind: 'pdf'; base64: string }; // PDF or scanned PDF, read natively by Claude

export interface ExtractionResult {
  statement: Statement;
  status: 'extracted' | 'needs_review';
  issues: string[];
  usage: { inputTokens: number; outputTokens: number; calls: number };
}

const SYSTEM = `Egy logisztikai cég göngyöleg-egyeztető rendszerének adatkinyerő lépése vagy.
Az ügyfél havi göngyölegegyenleg-kimutatását kapod. Feladatod: pontos átírás a submit_statement eszközbe.
Szabályok:
- A cikkódokat betűre pontosan úgy írd át, ahogy a dokumentumban állnak. Ne fordítsd le, ne javítsd, ne egységesítsd.
- Számot ne számolj ki és ne javíts ki. Ha egy cella olvashatatlan, a sor confidence értéke legyen 0.5 alatt.
- Dátum: YYYY-MM-DD. Irány: átadva/szennyes = receipt, visszakapva/tiszta = dispatch, selejt = scrap.
- Minden bizonylatsort vegyél fel, akkor is, ha kétszer szerepel.
- A választ KIZÁRÓLAG a submit_statement eszköz meghívásával add meg, szöveges válasz nélkül.`;

const TOOL: Anthropic.Tool = {
  name: 'submit_statement',
  description: 'A kimutatás teljes, pontos átirata.',
  input_schema: toInputSchema(ExtractedStatement),
};

function userContent(input: ExtractionInput): Anthropic.ContentBlockParam[] {
  return input.kind === 'text'
    ? [{ type: 'text', text: `Kimutatás (munkalapok, tabulátorral tagolt sorok):\n\n${input.text}` }]
    : [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: input.base64 } },
        { type: 'text', text: 'Írd át a fenti kimutatást.' },
      ];
}

/** Deterministic checks on the transcription. Returns human-readable issues. */
export function checkStatement(st: ExtractedStatement): string[] {
  const issues: string[] = [];
  for (const s of st.summary) {
    if (s.opening + s.received - s.returned - s.scrapped !== s.closing)
      issues.push(`${s.customerCode}: nyitó + átadva − visszakapva − selejt ≠ záró (${s.opening}+${s.received}−${s.returned}−${s.scrapped} ≠ ${s.closing})`);
    if (s.confidence < 0.8) issues.push(`${s.customerCode}: bizonytalan olvasat (${s.confidence})`);
    const rows = st.details.filter((d) => d.customerCode === s.customerCode);
    if (rows.length) {
      const sum = (dir: string) => rows.filter((r) => r.direction === dir).reduce((a, r) => a + r.qty, 0);
      if (sum('receipt') !== s.received) issues.push(`${s.customerCode}: a bizonylatsorok átadott összege (${sum('receipt')}) ≠ összesítő (${s.received})`);
      if (sum('dispatch') !== s.returned) issues.push(`${s.customerCode}: a bizonylatsorok visszakapott összege (${sum('dispatch')}) ≠ összesítő (${s.returned})`);
      if (sum('scrap') !== s.scrapped) issues.push(`${s.customerCode}: a selejtsorok összege (${sum('scrap')}) ≠ összesítő (${s.scrapped})`);
    }
  }
  return issues;
}

export async function extractStatement(opts: {
  client: MessagesClient;
  customerId: string;
  input: ExtractionInput;
  model?: string;
}): Promise<ExtractionResult> {
  const { client, customerId, input, model = DEFAULT_MODEL } = opts;
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userContent(input) }];
  const usage = { inputTokens: 0, outputTokens: 0, calls: 0 };

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await client.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      tools: [TOOL],
      tool_choice: { type: 'auto' }, // forced tool choice is not supported by every model
      messages,
    });
    usage.calls++;
    usage.inputTokens += res.usage.input_tokens;
    usage.outputTokens += res.usage.output_tokens;

    const call = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (!call) {
      // Answered in prose: ask once more for the tool call.
      messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] });
      messages.push({ role: 'user', content: 'Kérlek, add meg az átiratot a submit_statement eszköz meghívásával.' });
      continue;
    }
    const parsed = ExtractedStatement.safeParse(call.input);
    if (parsed.success) {
      const issues = checkStatement(parsed.data);
      const statement: Statement = {
        customerId,
        periodFrom: parsed.data.periodFrom,
        periodTo: parsed.data.periodTo,
        summary: parsed.data.summary.map(({ confidence: _c, ...s }) => s),
        details: parsed.data.details,
      };
      return { statement, status: issues.length ? 'needs_review' : 'extracted', issues, usage };
    }
    // One correction round: show the model exactly what failed validation.
    messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] });
    messages.push({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: call.id, is_error: true, content: `Séma-hiba, javítsd: ${parsed.error.message}` }],
    });
  }
  throw new Error('A kinyerés két próbálkozás után sem adott érvényes, sémának megfelelő eszközhívást.');
}
