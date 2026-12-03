// The whole run as one function that emits events: extract → reconcile → investigate → measure → save.
// The API route streams these events to the browser; tests can call it directly.
import type Anthropic from '@anthropic-ai/sdk';
import { CUSTOMERS } from './masterdata';
import { extractStatement, type ExtractionInput, type MessagesClient } from './ai/extract';
import { reconcile, totals } from './reconcile/engine';
import { evaluate } from './eval';
import { investigate, type AgentStep, type Investigation } from './agent/investigate';
import { loadData, supabase } from './data/source';
import type { Finding, ReconciliationResult } from './types';

export type RunEvent =
  | { type: 'stage'; stage: 'load' | 'extract' | 'reconcile' | 'agent' | 'save'; status: 'start' | 'done'; detail?: string; ms?: number }
  | { type: 'extraction'; status: 'extracted' | 'needs_review'; issues: string[]; rows: number; usage: { inputTokens: number; outputTokens: number; calls: number } }
  | { type: 'reconciliation'; result: ReconciliationResult; totals: ReturnType<typeof totals> }
  | { type: 'agent_step'; findingIndex: number; step: AgentStep }
  | { type: 'agent_done'; findingIndex: number; investigation: Omit<Investigation, 'steps'> & { correct: boolean | null } }
  | { type: 'eval'; precision: number; recall: number; truePositives: number; injected: number; missed: unknown[]; falsePositives: Finding[] }
  | { type: 'done'; runId: number | null; durationMs: number; tokens: { input: number; output: number }; origin: string }
  | { type: 'error'; message: string };

export async function runPipeline(opts: { client: MessagesClient; input: ExtractionInput; emit: (e: RunEvent) => void }) {
  const { client, input, emit } = opts;
  const t0 = Date.now();
  const customer = CUSTOMERS[0];
  const tokens = { input: 0, output: 0 };
  let stageStart = Date.now();
  const start = (stage: Extract<RunEvent, { type: 'stage' }>['stage'], detail?: string) => {
    stageStart = Date.now();
    emit({ type: 'stage', stage, status: 'start', detail });
  };
  const done = (stage: Extract<RunEvent, { type: 'stage' }>['stage'], detail?: string) =>
    emit({ type: 'stage', stage, status: 'done', detail, ms: Date.now() - stageStart });

  start('load');
  const data = await loadData(customer.id);
  done('load', `${data.source.movements.length} mozgás, ${data.source.washRuns.length} mosási futás (${data.origin === 'supabase' ? 'Supabase' : 'generátor'})`);

  start('extract', 'A Claude átírja az ügyfél kimutatását a rögzített sémába');
  const ex = await extractStatement({ client, customerId: customer.id, input });
  tokens.input += ex.usage.inputTokens;
  tokens.output += ex.usage.outputTokens;
  emit({ type: 'extraction', status: ex.status, issues: ex.issues, rows: ex.statement.details.length, usage: ex.usage });
  done('extract', `${ex.statement.details.length} bizonylatsor, ${ex.issues.length ? `${ex.issues.length} ellenőrizendő` : 'minden ellenőrzés rendben'}`);

  start('reconcile', 'Determinisztikus egyeztetés, AI nélkül');
  const source = { ...data.source, statement: ex.statement };
  const result = reconcile({ customer, opening: source.opening, movements: source.movements, statement: ex.statement, aliases: data.aliases });
  const t = totals(result);
  emit({ type: 'reconciliation', result, totals: t });
  done('reconcile', `${result.findings.length} tétel, ebből ${result.findings.filter((f) => f.class === 'unexplained').length} megmagyarázatlan`);

  const open = result.findings.map((f, i) => ({ f, i })).filter(({ f }) => f.class === 'unexplained');
  const investigations: { index: number; inv: Investigation; correct: boolean | null }[] = [];
  if (open.length) {
    start('agent', `${open.length} megmagyarázatlan tétel nyomozása, csak olvasó eszközökkel`);
    for (const { f, i } of open) {
      const inv = await investigate({
        client,
        ds: source,
        finding: f,
        periodFrom: result.periodFrom,
        periodTo: result.periodTo,
        onStep: (step) => emit({ type: 'agent_step', findingIndex: i, step }),
      });
      tokens.input += inv.usage.inputTokens;
      tokens.output += inv.usage.outputTokens;
      const truth = data.injected.find((e) => e.class === 'real_loss' && e.typeCode === f.typeCode);
      const correct = truth
        ? inv.conclusion?.rootCause === 'stocktake_correction' &&
          inv.conclusion.evidenceIds.some((id) => source.movements.find((m) => m.id === id || m.docNo === id)?.kind === 'correction')
        : null;
      investigations.push({ index: i, inv, correct });
      const { steps: _s, ...rest } = inv;
      emit({ type: 'agent_done', findingIndex: i, investigation: { ...rest, correct } });
    }
    done('agent');
  }

  const ev = evaluate(result.findings, data.injected);
  emit({ type: 'eval', precision: ev.precision, recall: ev.recall, truePositives: ev.truePositives, injected: data.injected.length, missed: ev.missed, falsePositives: ev.falsePositives });

  let runId: number | null = null;
  const db = supabase();
  if (db) {
    start('save');
    runId = await saveRun(db, { customerId: customer.id, ex, result, investigations, durationMs: Date.now() - t0, tokens });
    done('save', `futás #${runId}`);
  } else {
    emit({ type: 'stage', stage: 'save', status: 'done', detail: 'kihagyva: nincs Supabase beállítva', ms: 0 });
  }
  emit({ type: 'done', runId, durationMs: Date.now() - t0, tokens, origin: data.origin });
}

async function saveRun(
  db: NonNullable<ReturnType<typeof supabase>>,
  r: {
    customerId: string;
    ex: Awaited<ReturnType<typeof extractStatement>>;
    result: ReconciliationResult;
    investigations: { index: number; inv: Investigation }[];
    durationMs: number;
    tokens: { input: number; output: number };
  },
): Promise<number> {
  const must = <T>(res: { data: T | null; error: { message: string } | null }) => {
    if (res.error) throw new Error(`Supabase mentés: ${res.error.message}`);
    return res.data as T;
  };
  const st = must(
    await db
      .from('customer_statements')
      .insert({ customer_id: r.customerId, period_from: r.result.periodFrom, period_to: r.result.periodTo, file_type: 'xlsx', extracted_json: r.ex.statement, extraction_status: r.ex.status })
      .select('id')
      .single(),
  ) as { id: number };
  const run = must(
    await db
      .from('reconciliation_runs')
      .insert({ statement_id: st.id, finished_at: new Date().toISOString(), duration_ms: r.durationMs, tokens_in: r.tokens.input, tokens_out: r.tokens.output, result: { balances: r.result.balances } })
      .select('id')
      .single(),
  ) as { id: number };
  const byIndex = new Map(r.investigations.map((x) => [x.index, x.inv]));
  must(
    await db.from('discrepancies').insert(
      r.result.findings.map((f, i) => ({
        run_id: run.id,
        class: f.class,
        type_code: f.typeCode,
        counterpart_type_code: f.counterpartTypeCode ?? null,
        qty: f.qty,
        amount_eur: f.amountEur,
        doc_no: f.docNo ?? null,
        evidence: byIndex.get(i)?.conclusion?.evidenceIds ?? f.evidence,
        rule_note: f.note,
        ai_explanation: byIndex.get(i)?.conclusion?.explanation ?? null,
        status: f.class === 'unexplained' ? 'open' : 'explained',
      })),
    ),
  );
  const steps = r.investigations.flatMap(({ inv }) => inv.steps.map((s) => ({ run_id: run.id, seq: s.seq, tool_name: s.tool, input: s.input as Anthropic.Messages.ToolUseBlock['input'], output_summary: s.outputSummary })));
  if (steps.length) must(await db.from('agent_steps').insert(steps));
  return run.id;
}
