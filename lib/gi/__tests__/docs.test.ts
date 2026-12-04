// Document search for the assistant: synthetic contracts generated from the master data, keyword search,
// and answers that must rest on a passage a tool actually returned.
import { describe, expect, it } from 'vitest';
import { generateGi } from '../generator';
import { demoDocuments, documentList } from '../docs/contracts';
import { buildIndex, search, terms } from '../docs/search';
import { buildContext, runTool } from '../assistant/tools';
import { ask, collectNumbers, unverifiedNumbers } from '../assistant/assistant';
import type { MessagesClient } from '../../ai/extract';

const ds = generateGi();
const T = ds.tables;
const sections = demoDocuments(T);
const ix = buildIndex(sections);
const ctx = buildContext(T);
type Out = Record<string, never> & Record<string, unknown>;
type Res = { ref: string; document_id: string; section_title: string; page: number; text: string; partner_id: string | null };

function script(turns: ({ tool: string; input: unknown } | { answer: string; cited: string[] })[]): MessagesClient {
  let i = 0;
  return { messages: { create: async () => { const t = turns[Math.min(i++, turns.length - 1)]; const block = 'tool' in t ? { type: 'tool_use', id: `t${i}`, name: t.tool, input: t.input } : { type: 'tool_use', id: `t${i}`, name: 'submit_answer', input: t }; return { content: [block], usage: { input_tokens: 0, output_tokens: 0 } } as never; } } };
}

describe('synthetic contracts', () => {
  it('one contract per partner with a tariff, plus the general documents; deterministic', () => {
    const docs = documentList(sections);
    expect(docs.length).toBe(T.tariffs.length + 2);
    expect(JSON.stringify(demoDocuments(generateGi().tables))).toBe(JSON.stringify(sections));
    expect(new Set(sections.map((s) => s.ref)).size).toBe(sections.length);
  });
  it('states exactly the terms the rule engine uses (the contract and the tariff cannot drift apart)', () => {
    for (const t of T.tariffs.filter((x) => x.party_type === 'customer').slice(0, 25)) {
      const wait = sections.find((s) => s.document_id === `DOK-${t.party_id}` && s.section_title.startsWith('Várakozási'))!;
      const nums = collectNumbers(wait.text);
      for (const v of [Number(t.free_wait_min), Number(t.wait_rate_per_hour), Number(t.billing_increment_min)]) expect(nums, `${wait.ref}: ${v}`).toContain(v);
    }
  });
});

describe('search', () => {
  it('folds accents and matches inflected Hungarian words', () => {
    expect(terms('Várakozásért állásdíjat')).toEqual(terms('varakozas allasdij'));
  });
  it('finds the waiting clause of a given customer first', () => {
    const c = String(T.customers[3].id);
    const hits = search(ix, 'mennyi a díjmentes várakozás és az állásdíj', { partnerIds: [c] });
    expect(hits[0].section.document_id).toBe(`DOK-${c}`);
    expect(hits[0].section.section_title).toBe('Várakozási idő és állásdíj');
  });
  it('finds the surcharge clause of a subcontractor and the complaint deadline in the general terms', () => {
    const s = String(T.subcontractors[0].id);
    expect(search(ix, 'üzemanyag pótdíj', { partnerIds: [s] })[0].section.section_title).toBe('Pótdíjak');
    expect(search(ix, 'reklamáció kifogás határidő')[0].section.ref).toBe('DOK-ASZF#4');
  });
  it('returns nothing for words the documents do not contain', () => {
    expect(search(ix, 'kötbér vámkezelés biztosíték')).toEqual([]);
  });
  it('never leaks another partner when filtered', () => {
    const c = String(T.customers[0].id);
    for (const h of search(ix, 'fuvardíj számla pótdíj várakozás', { partnerIds: [c], limit: 8 })) expect(h.section.partner_id).toBe(c);
  });
});

describe('assistant tools on documents', () => {
  const c = T.customers[5];
  const tariff = T.tariffs.find((t) => t.party_id === c.id)!;
  it('search_documents returns passages with ref, page and text; unknown partner is an error', () => {
    const r = runTool(ctx, 'search_documents', { query: 'várakozás állásdíj', partner: String(c.id) }) as Out;
    const first = (r.results as Res[])[0];
    expect(first.ref).toBe(`DOK-${c.id}#3`);
    expect(first.page).toBe(1);
    expect(first.text).toContain(`${tariff.free_wait_min} perc`);
    expect((runTool(ctx, 'search_documents', { query: 'x', partner: 'Nincsilyen Kft' }) as Out).error).toBeTruthy();
  });
  it('get_document returns every section, and rejects an unknown id', () => {
    const d = runTool(ctx, 'get_document', { document_id: `DOK-${c.id}#3` }) as Out;
    expect((d.results as Res[]).length).toBe(8);
    expect((runTool(ctx, 'get_document', { document_id: 'DOK-X999' }) as Out).error).toBeTruthy();
  });
  it('numbers written the Hungarian way in a contract are verifiable, invented ones are not', () => {
    const known = collectNumbers({ text: 'állásdíjat fizet: 18 000 Ft óránként, a díj 2,5%-áig' });
    expect(unverifiedNumbers('Az állásdíj 18 000 Ft óránként, a plafon 2,5%.', known)).toEqual([]);
    expect(unverifiedNumbers('Az állásdíj 19 000 Ft óránként.', known)).toEqual(['19 000']);
  });
  it('an answer from a contract carries the cited passage as a source; an unseen clause is rejected', async () => {
    const ref = `DOK-${c.id}#3`;
    const res = await ask({
      client: script([{ tool: 'search_documents', input: { query: 'várakozás állásdíj', partner: String(c.id) } }, { answer: `A szerződés (${ref}) szerint ${tariff.free_wait_min} perc díjmentes.`, cited: [ref, 'DOK-C999#1'] }, { answer: `A szerződés (${ref}) szerint ${tariff.free_wait_min} perc díjmentes.`, cited: [ref, 'DOK-C999#1'] }]),
      ctx, question: 'Mennyi a díjmentes várakozás?',
    });
    expect(res.unverified).toEqual([]);
    expect(res.cited).toEqual([ref]);
    expect(res.rejected).toEqual(['DOK-C999#1']);
    expect(res.sources.map((s) => s.ref)).toEqual([ref]);
    expect(res.sources[0].text).toContain('díjmentes');
  });
});
