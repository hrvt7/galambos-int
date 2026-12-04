import { describe, expect, it } from 'vitest';
import { demoContext, runTool } from '../assistant/tools';
import { ask, numbersInText, unverifiedNumbers } from '../assistant/assistant';

const ctx = demoContext();
type Out = Record<string, any>;

// A scripted model: a list of turns, each either tool calls or a final answer.
function script(turns: ({ tool: string; input: unknown } | { answer: string; cited: string[] })[]) {
  let i = 0;
  return {
    messages: {
      create: async () => {
        const t = turns[Math.min(i++, turns.length - 1)];
        const block = 'tool' in t ? { type: 'tool_use', id: `t${i}`, name: t.tool, input: t.input } : { type: 'tool_use', id: `t${i}`, name: 'submit_answer', input: { answer: t.answer, cited: t.cited } };
        return { content: [block], usage: { input_tokens: 1, output_tokens: 1 } } as never;
      },
    },
  };
}

describe('assistant tools compute the numbers', () => {
  it('overview matches the rule results', () => {
    const o = runTool(ctx, 'get_overview', {}) as Out;
    expect(o.anomalies).toBe(ctx.result.anomalies.length);
    expect(o.by_group.reduce((s: number, g: Out) => s + g.count, 0)).toBe(o.anomalies);
    expect(Math.abs(o.exposure_eur - o.by_group.reduce((s: number, g: Out) => s + g.exposure_eur, 0))).toBeLessThan(0.05);
  });
  it('partner profile of the systematic overbiller', () => {
    const p = runTool(ctx, 'partner_profile', { partner: 'S07' }) as Out;
    expect(p.role).toBe('alvállalkozó');
    expect(p.anomalies_by_type.find((t: Out) => t.type === 'subcontractor_overbilled').count).toBe(8);
    expect(p.patterns.join(' ')).toContain('+5.0%');
  });
  it('margin ranking is consistent with its total', () => {
    const r = runTool(ctx, 'margin_ranking', { by: 'month', limit: 12 }) as Out;
    expect(r.rows).toHaveLength(6);
    expect(Math.abs(r.rows.reduce((s: number, x: Out) => s + x.margin_eur, 0) - r.total_margin_eur)).toBeLessThan(0.1);
  });
  it('the delayed site tops the waiting ranking', () => {
    const w = runTool(ctx, 'site_waiting', {}) as Out;
    expect(w.sites[0].location_id).toBe('LOC-C004');
  });
  it('order details accept a mistyped order number', () => {
    const d = runTool(ctx, 'order_details', { order_id: 'ord 2026/00728' }) as Out;
    expect(d.order.id).toBe('ORD-2026-00728');
    expect(d.anomalies.map((a: Out) => a.type)).toContain('order_not_invoiced');
  });
});

describe('number guard', () => {
  it('reads Hungarian-formatted numbers and skips ids, dates and tiny counts', () => {
    expect(numbersInText('16 564 € visszanyerhető, ORD-2026-00728 2026-11-03-án, 3 teendő, +5,0%').map((n) => n.value)).toEqual([16564, 5]);
  });
  it('accepts rounding of a tool number, rejects an invented one', () => {
    expect(unverifiedNumbers('összesen 1418 €', [1418.42])).toEqual([]);
    expect(unverifiedNumbers('összesen 2000 €', [1418.42])).toEqual(['2000']);
  });
});

describe('assistant loop', () => {
  it('answers with numbers taken from a tool, citations kept', async () => {
    const p = runTool(ctx, 'partner_profile', { partner: 'S07' }) as Out;
    const events: string[] = [];
    const res = await ask({
      client: script([{ tool: 'partner_profile', input: { partner: 'S07' } }, { answer: `Az S07 ${p.anomalies} eltérése ${Math.round(p.anomalies_exposure_eur)} € kitettséget jelent.`, cited: ['S07'] }]),
      ctx, question: 'Mennyit veszítünk az S07-en?', onEvent: (e) => events.push(e.t),
    });
    expect(res.unverified).toEqual([]);
    expect(res.cited).toEqual(['S07']);
    expect(events).toEqual(['step', 'answer']);
  });
  it('sends back an invented number once, then accepts the corrected answer', async () => {
    const o = runTool(ctx, 'get_overview', {}) as Out;
    const res = await ask({
      client: script([{ tool: 'get_overview', input: {} }, { answer: 'Kb. 99 999 € folyik el.', cited: [] }, { answer: `${Math.round(o.recoverable_eur)} € biztosan visszanyerhető.`, cited: [] }]),
      ctx, question: 'Mennyi pénz folyik el?',
    });
    expect(res.unverified).toEqual([]);
    expect(res.answer).toContain(String(Math.round(o.recoverable_eur)));
  });
  it('drops citations the model never received from a tool', async () => {
    const res = await ask({
      client: script([{ tool: 'site_waiting', input: {} }, { answer: 'A LOC-C004 telephelyen várnak a legtöbbet.', cited: ['LOC-C004', 'ORD-2026-99999'] }, { answer: 'A LOC-C004 telephelyen várnak a legtöbbet.', cited: ['LOC-C004', 'ORD-2026-99999'] }]),
      ctx, question: 'Hol várnak a legtöbbet?',
    });
    expect(res.cited).toEqual(['LOC-C004']);
    expect(res.rejected).toEqual(['ORD-2026-99999']);
  });
});

describe('observability hooks', () => {
  it('reports every model call, tool call and guard decision to an optional tracer, without changing the answer', async () => {
    const o = runTool(ctx, 'get_overview', {}) as Out;
    const turns = [{ tool: 'get_overview', input: {} }, { answer: 'Kb. 99 999 € folyik el.', cited: [] }, { answer: `${Math.round(o.recoverable_eur)} € biztosan visszanyerhető.`, cited: [] }];
    const plain = await ask({ client: script(turns), ctx, question: 'Mennyi pénz folyik el?' });
    const seen = { llm: 0, tools: [] as string[], guards: [] as boolean[] };
    const traced = await ask({
      client: script(turns), ctx, question: 'Mennyi pénz folyik el?',
      trace: { llm: async (_i, call) => { seen.llm++; return call(); }, tool: (name, _in, run) => { seen.tools.push(name); return run(); }, guard: (g) => { seen.guards.push(g.sentBack); } },
    });
    expect(traced.answer).toBe(plain.answer);
    expect(seen).toEqual({ llm: 3, tools: ['get_overview'], guards: [true, false] });
  });
});
