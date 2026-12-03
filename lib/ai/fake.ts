// A scripted stand-in for the Claude API, ONLY for checking the UI locally without a key (DEMO_FAKE_AI=1).
// It returns a perfect transcription of the generated statement and a short scripted investigation.
// The UI labels runs made with it, and it is refused in production.
import { generate } from '../../scripts/generate';
import type { MessagesClient } from './extract';

export function fakeClient(): MessagesClient {
  const ds = generate();
  const correction = ds.movements.find((m) => m.kind === 'correction')!;
  let agentTurn = 0;
  const reply = (input: unknown, name: string) => ({
    content: [{ type: 'tool_use', id: `fake_${Math.random().toString(36).slice(2)}`, name, input, caller: { type: 'direct' } }] as never,
    usage: { input_tokens: 0, output_tokens: 0 } as never,
  });
  return {
    messages: {
      create: async (params) => {
        await new Promise((r) => setTimeout(r, 400));
        const tool = params.tools?.map((t) => ('name' in t ? t.name : '')) ?? [];
        if (tool.includes('submit_statement')) {
          return reply({ periodFrom: ds.statement.periodFrom, periodTo: ds.statement.periodTo, summary: ds.statement.summary.map((s) => ({ ...s, confidence: 0.97 })), details: ds.statement.details }, 'submit_statement');
        }
        agentTurn++;
        if (agentTurn % 2 === 1) return reply({ typeCode: correction.typeCode, from: ds.periodFrom, to: ds.periodTo, kinds: ['correction'] }, 'get_movements');
        return reply(
          {
            rootCause: 'stocktake_correction',
            explanation: `[SZIMULÁLT MODELL] ${correction.date}-án ${-correction.qty} db ${correction.typeCode} leltárkorrekció (${correction.docNo}), amely az ügyfél kimutatásában nem szerepel.`,
            evidenceIds: [correction.id, correction.docNo!],
            confidence: 0.9,
            suggestedAction: 'Leltárjegyzőkönyv küldése az ügyfélnek.',
          },
          'submit_conclusion',
        );
      },
    },
  };
}
