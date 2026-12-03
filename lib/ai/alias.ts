// AI step 2: propose which internal packaging type an unknown customer code means.
// Output is only a proposal (status 'proposed'); a human approves it, after which code uses it deterministically.
import type Anthropic from '@anthropic-ai/sdk';
import { PACKAGING_TYPES } from '../masterdata';
import type { StatementDetail, TypeAlias } from '../types';
import { AliasProposal, toInputSchema } from './schemas';
import { DEFAULT_MODEL, type MessagesClient } from './extract';

const TOOL: Anthropic.Tool = {
  name: 'propose_alias',
  description: 'Javaslat: melyik belső göngyölegtípust jelenti az ügyfél kódja.',
  input_schema: toInputSchema(AliasProposal),
};

export async function proposeAlias(opts: {
  client: MessagesClient;
  customerId: string;
  aliasCode: string;
  approvedAliases: TypeAlias[];
  rowsWithCode: StatementDetail[];
  model?: string;
}): Promise<{ proposal: AliasProposal; alias: TypeAlias | null; usage: { inputTokens: number; outputTokens: number } }> {
  const { client, customerId, aliasCode, approvedAliases, rowsWithCode, model = DEFAULT_MODEL } = opts;
  const catalog = PACKAGING_TYPES.map((t) => `${t.code} | ${t.name} | család: ${t.family}`).join('\n');
  const known = approvedAliases.map((a) => `"${a.aliasCode}" → ${a.typeCode}`).join('\n') || '(nincs)';
  const rows = rowsWithCode.slice(0, 20).map((r) => `${r.date} ${r.docNo} ${r.direction} ${r.qty} db`).join('\n');

  const res = await client.messages.create({
    model,
    max_tokens: 1000,
    system:
      'Göngyölegtípus-megfeleltetést javasolsz. Csak a megadott törzsből választhatsz. Ha nem egyértelmű, typeCode legyen null. Indokolj röviden, magyarul. A választ kizárólag a propose_alias eszköz meghívásával add meg.',
    tools: [TOOL],
    tool_choice: { type: 'auto' },
    messages: [
      {
        role: 'user',
        content: `Ismeretlen ügyfélkód: "${aliasCode}"\n\nBelső törzs:\n${catalog}\n\nAz ügyfél már jóváhagyott kódjai:\n${known}\n\nSorok ezzel a kóddal:\n${rows}`,
      },
    ],
  });
  const call = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  const proposal = AliasProposal.parse(call?.input);
  // Guard: the model may only name a type that exists.
  const valid = proposal.typeCode && PACKAGING_TYPES.some((t) => t.code === proposal.typeCode);
  return {
    proposal,
    alias: valid ? { customerId, aliasCode, typeCode: proposal.typeCode!, status: 'proposed' } : null,
    usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
  };
}
