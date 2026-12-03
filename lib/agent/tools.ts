// Read-only tools for the investigating agent. Every tool is a plain, parameterised query.
// DataSource has an in-memory implementation now; a Supabase implementation runs the same queries in SQL.
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { ALIASES, PACKAGING_TYPES } from '../masterdata';
import { ledgerAt } from '../reconcile/ledger';
import type { Movement, Statement, WashRun } from '../types';

export interface DataSource {
  customerId: string;
  opening: Record<string, number>;
  movements: Movement[];
  washRuns: WashRun[];
  statement: Statement;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const typeCode = z.enum(PACKAGING_TYPES.map((t) => t.code) as [string, ...string[]]);
const MAX_ROWS = 60;

const cap = <T>(rows: T[]) => ({ rows: rows.slice(0, MAX_ROWS), total: rows.length, truncated: rows.length > MAX_ROWS });

export const TOOL_SCHEMAS = {
  get_movements: z.object({
    typeCode,
    from: isoDate,
    to: isoDate,
    kinds: z.array(z.enum(['receipt', 'dispatch', 'wash_reject', 'scrap_report', 'correction'])).optional(),
  }),
  get_document: z.object({ docNo: z.string().min(1) }),
  get_wash_runs: z.object({ typeCode, from: isoDate, to: isoDate }),
  get_ledger: z.object({ typeCode, day: isoDate }),
  get_statement_rows: z.object({ typeCode }),
} as const;
export type ToolName = keyof typeof TOOL_SCHEMAS;

const DESCRIPTIONS: Record<ToolName, string> = {
  get_movements: 'A raktári (WMS) mozgások egy típusra és időszakra. A kinds szűkíthet: receipt, dispatch, wash_reject, scrap_report, correction (leltárkorrekció, előjeles).',
  get_document: 'Egy bizonylat minden sora nálunk és az ügyfél kimutatásában is.',
  get_wash_runs: 'Mosósori műszakösszesítők egy típusra és időszakra (mosott és selejt darab).',
  get_ledger: 'A saját főkönyvi egyenlegünk egy típusra egy adott nap végén.',
  get_statement_rows: 'Az ügyfél kimutatásának összesítő sora és bizonylatsorai egy típusra.',
};

export function toolDefinitions(): Anthropic.Tool[] {
  return (Object.keys(TOOL_SCHEMAS) as ToolName[]).map((name) => {
    const { $schema: _s, ...schema } = z.toJSONSchema(TOOL_SCHEMAS[name]) as Record<string, unknown>;
    return { name, description: DESCRIPTIONS[name], input_schema: schema as Anthropic.Tool['input_schema'] };
  });
}

export function runTool(ds: DataSource, name: ToolName, rawInput: unknown): unknown {
  const parsed = TOOL_SCHEMAS[name].safeParse(rawInput);
  if (!parsed.success) return { error: `Érvénytelen paraméter: ${parsed.error.message}` };
  const input = parsed.data as Record<string, any>;

  switch (name) {
    case 'get_movements':
      return cap(
        ds.movements
          .filter((m) => m.typeCode === input.typeCode && m.date >= input.from && m.date <= input.to && (!input.kinds || input.kinds.includes(m.kind)))
          .map(({ id, date, kind, qty, docNo }) => ({ id, date, kind, qty, docNo: docNo ?? null })),
      );
    case 'get_document': {
      const ours = ds.movements.filter((m) => m.docNo === input.docNo).map(({ id, date, kind, typeCode, qty }) => ({ id, date, kind, typeCode, qty }));
      const theirs = ds.statement.details.filter((d) => d.docNo === input.docNo);
      return { docNo: input.docNo, ours, customer: theirs };
    }
    case 'get_wash_runs':
      return cap(
        ds.washRuns
          .filter((w) => w.typeCode === input.typeCode && w.date >= input.from && w.date <= input.to)
          .map(({ id, date, machine, washedQty, rejectedQty }) => ({ id, date, machine, washedQty, rejectedQty })),
      );
    case 'get_ledger':
      return { typeCode: input.typeCode, day: input.day, balance: ledgerAt(ds.opening, ds.movements, input.day)[input.typeCode] ?? 0 };
    case 'get_statement_rows':
      // The statement uses customer codes; the agent asks by internal code.
      return {
        summary: ds.statement.summary.filter((s) => codeMatches(ds, s.customerCode, input.typeCode)),
        details: cap(ds.statement.details.filter((d) => codeMatches(ds, d.customerCode, input.typeCode))),
      };
  }
}

// Customer code → internal code through the approved aliases.
const codeMatches = (ds: DataSource, customerCode: string, typeCode: string) =>
  customerCode === typeCode ||
  ALIASES.some((a) => a.customerId === ds.customerId && a.status === 'approved' && a.aliasCode === customerCode && a.typeCode === typeCode);

/** Every id or document number the agent may cite. */
export function knownEvidenceIds(ds: DataSource): Set<string> {
  const ids = new Set<string>();
  for (const m of ds.movements) {
    ids.add(m.id);
    if (m.docNo) ids.add(m.docNo);
  }
  for (const w of ds.washRuns) ids.add(w.id);
  for (const d of ds.statement.details) ids.add(d.docNo);
  return ids;
}
