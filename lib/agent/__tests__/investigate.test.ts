import { describe, expect, it } from 'vitest';
import { generate } from '../../../scripts/generate';
import { ALIASES, CUSTOMERS } from '../../masterdata';
import { reconcile } from '../../reconcile/engine';
import type { MessagesClient } from '../../ai/extract';
import { investigate, MAX_STEPS } from '../investigate';
import { runTool, type DataSource } from '../tools';

const ds = generate();
const source: DataSource = { customerId: ds.customerId, opening: ds.opening, movements: ds.movements, washRuns: ds.washRuns, statement: ds.statement };
const r = reconcile({ customer: CUSTOMERS[0], opening: ds.opening, movements: ds.movements, statement: ds.statement, aliases: ALIASES });
const unexplained = r.findings.find((f) => f.class === 'unexplained')!;
const correction = ds.movements.find((m) => m.kind === 'correction')!;

type Turn = { tool: string; input: unknown }[];
/** Scripted model: each turn is the list of tool calls the model makes. */
const scripted = (turns: Turn[]): MessagesClient & { seen: unknown[] } => {
  const seen: unknown[] = [];
  let i = 0;
  return {
    seen,
    messages: {
      create: async (params) => {
        seen.push(params);
        const turn = turns[Math.min(i++, turns.length - 1)];
        return {
          content: turn.map((c, k) => ({ type: 'tool_use', id: `tu_${i}_${k}`, name: c.tool, input: c.input, caller: { type: 'direct' } })) as never,
          usage: { input_tokens: 100, output_tokens: 50 } as never,
        };
      },
    },
  };
};
const conclude = (evidenceIds: string[]) => ({
  tool: 'submit_conclusion',
  input: { rootCause: 'stocktake_correction', explanation: 'November 18-án 14 db Gitterbox leltárhiányt könyveltünk le, az ügyfél erről nem kapott értesítést.', evidenceIds, confidence: 0.9, suggestedAction: 'Leltárjegyzőkönyv küldése az ügyfélnek.' },
});
const base = { ds: source, finding: unexplained, periodFrom: ds.periodFrom, periodTo: ds.periodTo };

describe('read-only tools', () => {
  it('find the stocktake correction', () => {
    const out = runTool(source, 'get_movements', { typeCode: 'GBOX', from: '2026-11-01', to: '2026-11-30', kinds: ['correction'] }) as { rows: { id: string; qty: number }[] };
    expect(out.rows).toEqual([expect.objectContaining({ id: correction.id, qty: -14 })]);
  });
  it('reject bad parameters instead of throwing', () => {
    expect(runTool(source, 'get_ledger', { typeCode: 'NOPE', day: 'tegnap' })).toHaveProperty('error');
  });
  it('show both sides of a document', () => {
    const out = runTool(source, 'get_document', { docNo: 'SZL-KI-7358' }) as { ours: unknown[]; customer: unknown[] };
    expect(out.ours.length).toBeGreaterThan(0);
    expect(out.customer.length).toBeGreaterThan(0);
  });
});

describe('investigate', () => {
  it('the engine leaves exactly the stocktake loss for the agent', () => {
    expect(unexplained).toMatchObject({ typeCode: 'GBOX', qty: 14 });
  });

  it('concludes with evidence it actually retrieved', async () => {
    const client = scripted([
      [{ tool: 'get_movements', input: { typeCode: 'GBOX', from: '2026-11-01', to: '2026-11-30', kinds: ['correction'] } }],
      [conclude([correction.id, 'LELTAR-1118'])],
    ]);
    const inv = await investigate({ ...base, client });
    expect(inv.stoppedBecause).toBe('concluded');
    expect(inv.conclusion?.rootCause).toBe('stocktake_correction');
    expect(inv.conclusion?.evidenceIds).toEqual([correction.id, 'LELTAR-1118']);
    expect(inv.rejectedEvidence).toEqual([]);
    expect(inv.steps.map((s) => s.tool)).toEqual(['get_movements', 'submit_conclusion']);
  });

  it('rejects invented ids and ids it never saw; with nothing left the cause is undetermined', async () => {
    const client = scripted([
      [{ tool: 'get_ledger', input: { typeCode: 'GBOX', day: '2026-11-30' } }],
      [conclude(['MOV-99999', correction.id])], // correction exists but was never returned to the agent
    ]);
    const inv = await investigate({ ...base, client });
    expect(inv.rejectedEvidence).toEqual(['MOV-99999', correction.id]);
    expect(inv.conclusion?.rootCause).toBe('undetermined');
    expect(inv.conclusion?.confidence).toBe(0);
  });

  it(`stops at the step limit (${MAX_STEPS}) instead of looping`, async () => {
    const client = scripted([[{ tool: 'get_ledger', input: { typeCode: 'GBOX', day: '2026-11-30' } }]]);
    const inv = await investigate({ ...base, client });
    expect(inv.stoppedBecause).toBe('step_limit');
    expect(inv.conclusion).toBeNull();
    expect(inv.steps.length).toBeLessThanOrEqual(MAX_STEPS + 3);
  });

  it('offers only read-only tools plus the conclusion', async () => {
    const client = scripted([[conclude(['LELTAR-1118'])]]);
    await investigate({ ...base, client });
    const names = (client.seen[0] as { tools: { name: string }[] }).tools.map((t) => t.name).sort();
    expect(names).toEqual(['get_document', 'get_ledger', 'get_movements', 'get_statement_rows', 'get_wash_runs', 'submit_conclusion']);
  });
});
