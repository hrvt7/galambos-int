// Optional AI helper for the import pipeline: proposes target fields for column headers the dictionary
// does not know (e.g. an unfamiliar TMS in Slovak, or cryptic abbreviations). It only sees headers and
// up to 5 sample values per column, never whole files. Proposals are typed-checked by the pipeline and
// shown to the user as "AI javaslat" for confirmation; a confirmed mapping is saved and reused.
import type Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODEL, type MessagesClient } from '../../ai/extract';
import type { MappingSuggester, ValueSuggester } from './pipeline';

const TOOL_NAME = 'submit_mapping';

export function aiSuggester(client: MessagesClient, model = DEFAULT_MODEL): MappingSuggester {
  return async ({ entity, unmapped }) => {
    const fields = entity.fields.map((f) => `- ${f.name} (${f.type}${f.required ? ', kötelező' : ''})${f.enumMap ? `: értékek pl. ${Object.keys(f.enumMap).slice(0, 6).join(', ')}` : ''}`).join('\n');
    const cols = unmapped.map((c) => `- "${c.header}" (${c.looksLike}) minták: ${c.samples.map((s) => JSON.stringify(s)).join(', ')}`).join('\n');
    const tool: Anthropic.Tool = {
      name: TOOL_NAME,
      description: 'Oszlop → mező hozzárendelés. Csak biztos párosítást adj meg; a bizonytalan oszlopot hagyd ki.',
      input_schema: {
        type: 'object',
        properties: { mapping: { type: 'array', items: { type: 'object', properties: { header: { type: 'string' }, field: { type: 'string', enum: entity.fields.map((f) => f.name) } }, required: ['header', 'field'] } } },
        required: ['mapping'],
      },
    };
    const messages: Anthropic.MessageParam[] = [{
      role: 'user',
      content: `Egy logisztikai cég exportfájlját töltjük be a "${entity.label}" táblába.\nCélmezők:\n${fields}\n\nEzeket az oszlopokat nem ismertük fel:\n${cols}\n\nAdd meg a submit_mapping eszközzel, melyik oszlop melyik mező. Egy mezőt csak egy oszlophoz rendelj. Szöveges válasz nélkül.`,
    }];
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await client.messages.create({ model, max_tokens: 1024, tools: [tool], tool_choice: { type: 'auto' }, messages });
      const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === TOOL_NAME);
      if (use) {
        const out: Record<string, string> = {};
        for (const m of (use.input as { mapping?: { header: string; field: string }[] }).mapping ?? []) if (unmapped.some((c) => c.header === m.header)) out[m.header] = m.field;
        return out;
      }
      messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] }, { role: 'user', content: 'Kérlek, a submit_mapping eszközzel válaszolj.' });
    }
    return {};
  };
}

/** Translates unknown coded values (event names, line kinds, statuses) onto the allowed codes. */
export function aiValueSuggester(client: MessagesClient, model = DEFAULT_MODEL): ValueSuggester {
  return async ({ entity, field, header, values, allowed }) => {
    const tool: Anthropic.Tool = {
      name: 'submit_values',
      description: 'Érték → kód megfeleltetés. Csak biztos párosítást adj meg; amit nem tudsz, hagyd ki.',
      input_schema: { type: 'object', properties: { mapping: { type: 'array', items: { type: 'object', properties: { value: { type: 'string' }, code: { type: 'string', enum: allowed } }, required: ['value', 'code'] } } }, required: ['mapping'] },
    };
    const messages: Anthropic.MessageParam[] = [{
      role: 'user',
      content: `Logisztikai export, "${entity.label}" tábla, "${header}" oszlop (${field.name}). Megengedett kódok: ${allowed.join(', ')}.\nEzeket az értékeket nem ismertük fel:\n${values.map((v) => `- ${JSON.stringify(v)}`).join('\n')}\nAdd meg a submit_values eszközzel, melyik érték melyik kód. Szöveges válasz nélkül.`,
    }];
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await client.messages.create({ model, max_tokens: 1500, tools: [tool], tool_choice: { type: 'auto' }, messages });
      const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === 'submit_values');
      if (use) return Object.fromEntries(((use.input as { mapping?: { value: string; code: string }[] }).mapping ?? []).map((x) => [x.value, x.code]));
      messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] }, { role: 'user', content: 'Kérlek, a submit_values eszközzel válaszolj.' });
    }
    return {};
  };
}
