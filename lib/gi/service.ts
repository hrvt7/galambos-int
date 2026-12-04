// Server-side orchestration for the Galambos Intelligence console: import files → analyze → a compact payload for the UI.
import { AS_OF, ORG_ID, PERIOD, generateGi } from './generator';
import { messyExports } from './messy';
import { parseFileTables } from './import/parse';
import { fieldLabel } from './import/labels';
import { autoMap, importTable, profileColumns, type ImportResult } from './import/pipeline';
import { ENTITIES } from './import/schema';
import { toTables } from './import/load';
import { runRules, type Anomaly, type Insight, type Unchecked } from './rules';
import { evaluate, type EvalResult } from './eval';
import type { MappingSuggester, ValueSuggester } from './import/pipeline';

export const TYPE_LABELS: Record<string, string> = {
  unbilled_waiting_time: 'Ki nem számlázott várakozás',
  customer_underbilled: 'Alulszámlázott fuvardíj',
  order_not_invoiced: 'Ki nem számlázott fuvar',
  date_mismatch: 'Eltérő teljesítési dátum',
  subcontractor_overbilled: 'Alvállalkozói túlszámlázás',
  unauthorized_surcharge: 'Nem szerződött pótdíj',
  duplicate_invoice: 'Duplikált számla',
  negative_margin: 'Negatív fedezet',
  missing_pod: 'Hiányzó POD',
  missing_packaging_return: 'Vissza nem érkezett göngyöleg',
  repeated_delay: 'Ismétlődő késés',
  cost_increase: 'Szokatlan költségnövekedés',
};
export const TYPE_GROUP: Record<string, 'bevétel' | 'költség' | 'kockázat' | 'működés'> = {
  unbilled_waiting_time: 'bevétel', customer_underbilled: 'bevétel', order_not_invoiced: 'bevétel',
  subcontractor_overbilled: 'költség', unauthorized_surcharge: 'költség', duplicate_invoice: 'költség', cost_increase: 'költség',
  negative_margin: 'kockázat', missing_pod: 'kockázat', date_mismatch: 'kockázat', missing_packaging_return: 'kockázat',
  repeated_delay: 'működés',
};

/** Money that can actually come back: unbilled revenue and overpaid cost. An own double-issued invoice is a liability. */
export const isRecoverable = (a: Pick<Anomaly, 'type' | 'liability'>) =>
  (TYPE_GROUP[a.type] === 'bevétel' || TYPE_GROUP[a.type] === 'költség') && a.type !== 'cost_increase' && !a.liability;
export const UNCHECKED_LABELS: Record<Unchecked['reason'], string> = {
  no_customer_tariff: 'Nincs tarifa az ügyfélhez',
  no_subcontractor_tariff: 'Nincs tarifa az alvállalkozóhoz',
  no_fx_rate: 'Nincs árfolyam a dátumra',
};

export interface FileReport {
  file: string;
  entity: string;
  entityLabel: string;
  stats: ImportResult['stats'];
  mapping: { header: string; field: string | null; source: string; aiValues?: Record<string, string> }[];
  missingRequired: string[];
  errors: { row: number; message: string }[];
  ms: number;
}
export type RunEvent =
  | { t: 'start'; files: string[] }
  | { t: 'file'; report: FileReport }
  | { t: 'rules'; byType: ConsolePayload['byType']; ms: number }
  | { t: 'done'; payload: ConsolePayload }
  | { t: 'error'; message: string };

export interface FlowSummary {
  sources: { key: string; label: string; rows: number }[];
  load: { rows: number; ok: number; rejected: number; duplicates: number };
  groups: { group: string; count: number; exposureEur: number }[];
  severity: { high: number; medium: number; low: number };
}

export interface ConsolePayload {
  flow: FlowSummary;
  org: string;
  period: { from: string; to: string };
  asOf: string;
  source: 'generator' | 'import';
  files: FileReport[];
  timing: { importMs: number; rulesMs: number };
  totals: { anomalies: number; exposureEur: number; high: number; recoverableEur: number; creditNoteEur: number; rows: number };
  /** Rows the rules could not check (missing tariff or FX rate). Zero on the complete demo dataset. */
  unchecked: { total: number; byReason: { reason: string; label: string; count: number; examples: string[]; detail: string }[] };
  byType: { type: string; label: string; group: string; count: number; exposureEur: number }[];
  anomalies: (Anomaly & { label: string; group: string; counterparty: string })[];
  insights: Insight[];
  evidenceRows: Record<string, Record<string, unknown>>; // "table:id" → row
  evaluation: EvalResult | null;
}

/** Guesses which entity a file holds: the one whose required fields are best covered by its headers. */
export function detectEntity(raw: { headers: string[]; rows: string[][] }, name: string): string {
  if (/telemat|gps|event/i.test(name)) return 'shipment_events';
  const profile = profileColumns({ headers: raw.headers, rows: raw.rows.slice(0, 50) });
  let best = 'transport_orders', bestScore = -1;
  for (const def of Object.values(ENTITIES)) {
    const mapped = new Set(autoMap(def, profile).filter((m) => m.field).map((m) => m.field));
    const req = def.fields.filter((f) => f.required);
    const score = req.filter((f) => mapped.has(f.name)).length / req.length + mapped.size * 0.01;
    if (score > bestScore) [best, bestScore] = [def.entity, score];
  }
  return best;
}

/** A column-mapping decision the user confirmed on the review screen, for one source (file or file › sheet). */
export interface ConfirmedSource {
  entity: string;
  mapping: Record<string, string | null>; // every header → field, or null to skip the column
  values?: Record<string, Record<string, string>>; // field → source value → code
}

/** What the review screen shows for one source: the proposed mapping, where each proposal came from, samples. */
export interface SourceProposal {
  source: string;
  entity: string;
  entityLabel: string;
  rows: number;
  columns: { header: string; field: string | null; from: 'dictionary' | 'ai' | 'saved' | 'none'; samples: string[] }[];
  aiValues: { field: string; header: string; values: Record<string, string> }[];
  fields: { name: string; label: string; required: boolean }[];
  missingRequired: string[];
  entities: { entity: string; label: string }[];
}

const sourceName = (file: string, raw: { sheet?: string }, many: boolean) => (many && raw.sheet ? `${file} › ${raw.sheet}` : file);

/** Step 1 of an upload: read the files and propose a mapping (dictionary first, AI for the rest). Nothing is
 *  imported here; the user confirms or corrects every proposal before step 2 runs. */
export async function proposeMappings(files: { name: string; data: Buffer }[], suggest?: MappingSuggester, suggestValues?: ValueSuggester, entityOverride: Record<string, string> = {}): Promise<SourceProposal[]> {
  const out: SourceProposal[] = [];
  for (const f of files) {
    const tables = await parseFileTables(f.name, f.data);
    for (const raw of tables) {
      const source = sourceName(f.name, raw, tables.length > 1);
      const entity = entityOverride[source] && ENTITIES[entityOverride[source]] ? entityOverride[source] : detectEntity(raw, source);
      const res = await importTable({ ...raw, rows: raw.rows.slice(0, 2000) }, { entity, suggest, suggestValues });
      const def = ENTITIES[entity];
      out.push({
        source, entity, entityLabel: def.label, rows: raw.rows.length,
        columns: res.mapping.map((m, i) => ({
          header: m.header, field: m.field,
          from: m.source === 'ai' ? 'ai' : m.source === 'saved' ? 'saved' : m.field ? 'dictionary' : 'none',
          samples: [...new Set(raw.rows.map((r) => (r[i] ?? '').trim()).filter(Boolean))].slice(0, 3),
        })),
        aiValues: res.mapping.filter((m) => m.aiValues && m.field).map((m) => ({ field: m.field!, header: m.header, values: m.aiValues! })),
        fields: def.fields.map((x) => ({ name: x.name, label: fieldLabel(x.name), required: !!x.required })),
        missingRequired: res.missingRequired,
        entities: Object.values(ENTITIES).map((e) => ({ entity: e.entity, label: e.label })),
      });
    }
  }
  return out;
}

/** Problems that block a confirmed mapping: unknown entity or field, a field used twice, a required field missing. */
export function checkConfirmed(c: ConfirmedSource): string[] {
  const def = ENTITIES[c.entity];
  if (!def) return [`ismeretlen adattípus: ${c.entity}`];
  const out: string[] = [];
  const used = Object.values(c.mapping).filter((x): x is string => !!x);
  for (const f of used) if (!def.fields.some((x) => x.name === f)) out.push(`ismeretlen mező: ${f}`);
  for (const f of new Set(used)) if (used.filter((x) => x === f).length > 1) out.push(`${fieldLabel(f)}: több oszlophoz is hozzárendelve`);
  for (const f of def.fields) if (f.required && !used.includes(f.name)) out.push(`${fieldLabel(f.name)}: kötelező, nincs oszlop hozzárendelve`);
  return out;
}

export async function importFiles(files: { name: string; data: Buffer }[], suggest?: MappingSuggester, onFile?: (r: FileReport) => void, suggestValues?: ValueSuggester, confirmed?: Record<string, ConfirmedSource>) {
  const reports: FileReport[] = [];
  const results: ImportResult[] = [];
  for (const f of files) {
    const tables = await parseFileTables(f.name, f.data);
    // a workbook can hold several exports, one per sheet: each sheet is imported on its own
    for (const raw of tables) await importOne(raw, sourceName(f.name, raw, tables.length > 1));
  }
  return { reports, tables: toTables(results, ORG_ID) };

  async function importOne(raw: Awaited<ReturnType<typeof parseFileTables>>[number], name: string) {
    const t0 = performance.now();
    const conf = confirmed?.[name];
    if (confirmed && !conf) throw new Error(`${name}: nincs jóváhagyott oszlophozzárendelés.`);
    if (conf) {
      const problems = checkConfirmed(conf);
      if (problems.length) throw new Error(`${name}: ${problems.join('; ')}`);
    }
    const entity = conf?.entity ?? detectEntity(raw, name);
    // a confirmed mapping is applied exactly: every header is decided, no AI runs
    const res = conf
      ? await importTable(raw, { entity, savedMapping: Object.fromEntries(raw.headers.map((h) => [h, conf.mapping[h] ?? null])), savedValues: conf.values })
      : await importTable(raw, { entity, suggest, suggestValues });
    results.push(res);
    reports.push({
      file: name, entity, entityLabel: ENTITIES[entity].label, stats: res.stats, missingRequired: res.missingRequired,
      mapping: res.mapping.map((m) => ({ header: m.header, field: m.field, source: m.source, aiValues: m.aiValues })),
      errors: res.errors.slice(0, 12).map((e) => ({ row: e.row, message: e.message })), ms: Math.round(performance.now() - t0),
    });
    onFile?.(reports[reports.length - 1]);
    await new Promise((r) => setImmediate(r)); // let the stream flush between files
  }
}

export async function demoFiles() {
  const f = await messyExports(generateGi());
  return (['megbizasok.csv', 'telematika.csv', 'dokumentumok.csv', 'szamlak.xlsx', 'koltsegek.csv', 'raktar.csv'] as const).map((name) => {
    const d = f[name];
    return { name, data: typeof d === 'string' ? Buffer.from(d, 'utf8') : d };
  });
}

export async function buildConsole(opts: { mode: 'generator' | 'demo-files' | 'upload'; files?: { name: string; data: Buffer }[]; suggest?: MappingSuggester; suggestValues?: ValueSuggester; confirmed?: Record<string, ConfirmedSource>; onEvent?: (e: RunEvent) => void }): Promise<ConsolePayload> {
  const emit = opts.onEvent ?? (() => {});
  const ds = generateGi(); // master data (customers, tariffs, FX, fleet costs, warehouse) comes from here in the demo
  let tables = ds.tables as Record<string, Record<string, unknown>[]>;
  let reports: FileReport[] = [];
  const t0 = performance.now();
  if (opts.mode !== 'generator') {
    const files = opts.mode === 'demo-files' ? await demoFiles() : opts.files ?? [];
    emit({ t: 'start', files: files.map((f) => f.name) });
    const imp = await importFiles(files, opts.suggest, (report) => emit({ t: 'file', report }), opts.suggestValues, opts.confirmed);
    reports = imp.reports;
    const loaded = Object.fromEntries(Object.entries(imp.tables).filter(([, v]) => v.length));
    if (opts.mode === 'upload') {
      const MASTER = ['organizations', 'data_sources', 'fx_rates', 'customers', 'subcontractors', 'suppliers', 'locations', 'vehicles', 'tariffs'];
      tables = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, MASTER.includes(k) ? v : []]));
    }
    tables = { ...tables, ...loaded };
  }
  const t1 = performance.now();
  const res = runRules(tables, { asOf: AS_OF });
  const t2 = performance.now();

  const names = new Map<string, string>();
  for (const t of ['customers', 'subcontractors', 'suppliers']) for (const r of tables[t] ?? []) names.set(String(r.id), String(r.name));
  for (const l of tables.locations ?? []) names.set(String(l.id), String(l.name));
  const anomalies = res.anomalies.map((a) => ({ ...a, label: TYPE_LABELS[a.type] ?? a.type, group: TYPE_GROUP[a.type] ?? 'működés', counterparty: a.counterparty_id ? `${names.get(a.counterparty_id) ?? a.counterparty_id}` : '' }));

  const byTypeMap = new Map<string, { count: number; exposureEur: number }>();
  for (const a of anomalies) {
    const s = byTypeMap.get(a.type) ?? { count: 0, exposureEur: 0 };
    s.count++; s.exposureEur += a.exposure_eur;
    byTypeMap.set(a.type, s);
  }
  const byType = [...byTypeMap].map(([type, s]) => ({ type, label: TYPE_LABELS[type] ?? type, group: TYPE_GROUP[type] ?? 'működés', count: s.count, exposureEur: Math.round(s.exposureEur) })).sort((a, b) => b.exposureEur - a.exposureEur);

  // Evidence rows the UI can open without another round trip
  const index = new Map<string, Map<string, Record<string, unknown>>>();
  const evidenceRows: ConsolePayload['evidenceRows'] = {};
  for (const a of anomalies) for (const e of a.evidence) {
    if (!index.has(e.source_table)) index.set(e.source_table, new Map((tables[e.source_table] ?? []).map((r) => [String(r.id), r])));
    const row = index.get(e.source_table)!.get(e.source_id);
    if (row) evidenceRows[`${e.source_table}:${e.source_id}`] = row;
  }

  emit({ t: 'rules', byType, ms: Math.round(t2 - t1) });

  const SRC: Record<string, string> = { transport_orders: 'Megbízások', shipment_events: 'Telematika', documents: 'CMR / POD', invoice_lines: 'Számlák', cost_items: 'Költségek', warehouse_movements: 'Raktár' };
  const sources = opts.mode === 'generator'
    ? [['transport_orders', 'Megbízások'], ['shipment_events', 'Telematika'], ['documents', 'CMR / POD'], ['invoice_lines', 'Számlák'], ['cost_items', 'Költségek'], ['warehouse_movements', 'Raktár']].map(([k, l]) => ({ key: k, label: l, rows: tables[k]?.length ?? 0 }))
    : reports.map((f) => ({ key: f.entity, label: SRC[f.entity] ?? f.entityLabel, rows: f.stats.rows }));
  const sum = (f: (x: FileReport) => number) => reports.reduce((a, x) => a + f(x), 0);
  const flow: FlowSummary = {
    sources,
    load: opts.mode === 'generator' ? { rows: sources.reduce((a, x) => a + x.rows, 0), ok: sources.reduce((a, x) => a + x.rows, 0), rejected: 0, duplicates: 0 } : { rows: sum((x) => x.stats.rows), ok: sum((x) => x.stats.ok), rejected: sum((x) => x.stats.errors), duplicates: sum((x) => x.stats.duplicates) },
    groups: (['bevétel', 'költség', 'kockázat', 'működés'] as const).map((g) => ({ group: g, count: anomalies.filter((a) => a.group === g).length, exposureEur: Math.round(anomalies.filter((a) => a.group === g).reduce((s2, a) => s2 + a.exposure_eur, 0)) })),
    severity: { high: anomalies.filter((a) => a.severity === 'high').length, medium: anomalies.filter((a) => a.severity === 'medium').length, low: anomalies.filter((a) => a.severity === 'low').length },
  };

  const exposure = anomalies.reduce((s, a) => s + a.exposure_eur, 0);
  const recoverable = anomalies.filter(isRecoverable).reduce((s, a) => s + a.exposure_eur, 0);
  const creditNote = anomalies.filter((a) => a.liability).reduce((s, a) => s + a.exposure_eur, 0);
  const reasons = [...new Set(res.unchecked.map((u) => u.reason))];
  const unchecked = {
    total: new Set(res.unchecked.map((u) => `${u.ref_table}:${u.ref_id}`)).size,
    byReason: reasons.map((r) => {
      const xs = res.unchecked.filter((u) => u.reason === r);
      return { reason: r, label: UNCHECKED_LABELS[r], count: xs.length, examples: xs.slice(0, 5).map((u) => u.ref_id), detail: xs[0].detail };
    }),
  };
  const rows = ['transport_orders', 'shipment_events', 'documents', 'invoices', 'invoice_lines', 'cost_items', 'warehouse_movements'].reduce((s, t) => s + (tables[t]?.length ?? 0), 0);

  const payload: ConsolePayload = {
    flow,
    org: String(ds.tables.organizations[0].name), period: PERIOD, asOf: AS_OF,
    source: opts.mode === 'generator' ? 'generator' : 'import', files: reports,
    timing: { importMs: Math.round(t1 - t0), rulesMs: Math.round(t2 - t1) },
    totals: { anomalies: anomalies.length, exposureEur: Math.round(exposure), high: anomalies.filter((a) => a.severity === 'high').length, recoverableEur: Math.round(recoverable), creditNoteEur: Math.round(creditNote), rows },
    unchecked,
    byType, anomalies, insights: res.insights, evidenceRows,
    evaluation: opts.mode === 'upload' ? null : evaluate(res.anomalies, ds.groundTruth, ds.noise),
  };
  emit({ t: 'done', payload });
  return payload;
}
