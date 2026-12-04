// GALAMBOS INTELLIGENCE – import pipeline (Module "Adatbetöltés").
// parse → profile → map columns → normalize → validate → de-duplicate. Deterministic; the optional AI step
// only *suggests* mappings for headers the dictionary does not know, and a human confirms them.
import { createHash } from 'node:crypto';
import { ENTITIES, type EntityDef, type FieldDef } from './schema';
import {
  detectDecimal, normHeader, parseBool, parseCurrency, parseDate, parseEnum, parseId, parseMoney, parseNumber, parseTimestamp, type Parsed,
} from './normalize';
import type { RawTable } from './parse';

export interface ColumnProfile {
  header: string;
  filled: number; // share of non-empty cells
  distinct: number;
  looksLike: 'date' | 'timestamp' | 'number' | 'text';
  decimal: ',' | '.';
  samples: string[];
}
export interface MappingEntry {
  header: string;
  field: string | null; // null = ignored column
  score: number; // 0..1, 1 = exact dictionary match
  source: 'saved' | 'dictionary' | 'ai' | 'manual' | 'none';
  aiValues?: Record<string, string>; // enum values the AI translated (shown to the user for confirmation)
}
export interface RowError {
  row: number; // 1-based data row (header excluded)
  field?: string;
  value?: string;
  message: string;
}
export interface ImportResult {
  entity: string;
  fingerprint: string; // header fingerprint → saved mappings are reused next time
  profile: ColumnProfile[];
  mapping: MappingEntry[];
  missingRequired: string[];
  records: Record<string, unknown>[];
  errors: RowError[];
  duplicates: { row: number; key: string; conflicting: boolean }[];
  stats: { rows: number; ok: number; errors: number; duplicates: number };
}
export type MappingSuggester = (input: { entity: EntityDef; unmapped: ColumnProfile[] }) => Promise<Record<string, string>>;
/** Maps unknown values of a coded column (e.g. "Arrived at pickup") onto the allowed codes. Only distinct values are sent. */
export type ValueSuggester = (input: { entity: EntityDef; field: FieldDef; header: string; values: string[]; allowed: string[] }) => Promise<Record<string, string>>;

export interface ImportOptions {
  entity: string;
  savedMapping?: Record<string, string | null>; // header → field, from column_mappings
  existingKeys?: Set<string>; // natural keys already in the database
  suggest?: MappingSuggester; // optional AI helper
  suggestValues?: ValueSuggester; // optional AI helper for coded values
  savedValues?: Record<string, Record<string, string>>; // field → confirmed value translations (source value → code)
  tz?: string;
}

export const fileSha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const headerFingerprint = (entity: string, headers: string[]) =>
  createHash('sha256').update(`${entity}:${headers.map(normHeader).sort().join('|')}`).digest('hex').slice(0, 16);

export function profileColumns(t: RawTable): ColumnProfile[] {
  return t.headers.map((header, i) => {
    const vals = t.rows.map((r) => (r[i] ?? '').trim());
    const nonEmpty = vals.filter(Boolean);
    const sample = nonEmpty.slice(0, 200);
    const share = (f: (v: string) => boolean) => (sample.length ? sample.filter(f).length / sample.length : 0);
    const decimal = detectDecimal(sample);
    let looksLike: ColumnProfile['looksLike'] = 'text';
    if (share((v) => /\d{1,2}:\d{2}/.test(v) && parseTimestamp(v).ok) > 0.9) looksLike = 'timestamp';
    else if (share((v) => parseDate(v).ok && !/^\d{1,4}$/.test(v)) > 0.9) looksLike = 'date';
    else if (share((v) => parseNumber(v, decimal).ok) > 0.9) looksLike = 'number';
    return { header, filled: vals.length ? nonEmpty.length / vals.length : 0, distinct: new Set(nonEmpty).size, looksLike, decimal, samples: [...new Set(nonEmpty)].slice(0, 5) };
  });
}

const typeFits = (f: FieldDef, p: ColumnProfile) => {
  if (f.type === 'date') return p.looksLike === 'date' || p.looksLike === 'timestamp';
  if (f.type === 'timestamp') return p.looksLike === 'timestamp';
  if (f.type === 'money' || f.type === 'number' || f.type === 'integer') return p.looksLike === 'number';
  return true;
};

/** Dictionary matching: exact synonym (1.0) beats containment (0.7); types must fit; one field per column. */
export function autoMap(def: EntityDef, profile: ColumnProfile[], saved: Record<string, string | null> = {}): MappingEntry[] {
  const cands: { col: number; field: string; score: number }[] = [];
  profile.forEach((p, col) => {
    const h = normHeader(p.header);
    for (const f of def.fields) {
      if (!typeFits(f, p)) continue;
      let score = 0;
      for (const s of f.synonyms) {
        const sn = normHeader(s);
        if (h === sn) score = Math.max(score, 1);
        else if (sn.length >= 4 && (` ${h} `.includes(` ${sn} `) || ` ${sn} `.includes(` ${h} `))) score = Math.max(score, 0.7);
      }
      if (score) cands.push({ col, field: f.name, score });
    }
  });
  cands.sort((a, b) => b.score - a.score || a.col - b.col);
  const out: MappingEntry[] = profile.map((p) => ({ header: p.header, field: null, score: 0, source: 'none' }));
  const usedField = new Set<string>();
  // saved mappings first (the user already confirmed these)
  profile.forEach((p, col) => {
    if (p.header in saved) {
      const f = saved[p.header];
      out[col] = { header: p.header, field: f, score: 1, source: 'saved' };
      if (f) usedField.add(f);
    }
  });
  for (const c of cands) {
    if (out[c.col].source !== 'none' || usedField.has(c.field)) continue;
    out[c.col] = { header: profile[c.col].header, field: c.field, score: c.score, source: 'dictionary' };
    usedField.add(c.field);
  }
  return out;
}

function parseField(f: FieldDef, raw: string, decimal: ',' | '.', tz: string): Parsed<unknown> {
  switch (f.type) {
    case 'id': return parseId(raw);
    case 'text': return { ok: true, value: raw.trim() };
    case 'date': return parseDate(raw);
    case 'timestamp': return parseTimestamp(raw, tz);
    case 'money': return parseMoney(raw, decimal);
    case 'number': {
      const n = parseNumber(raw, decimal);
      return n.ok ? { ok: true, value: String(n.value) } : n;
    }
    case 'integer': {
      const n = parseNumber(raw, decimal);
      if (!n.ok) return n;
      return Number.isInteger(n.value) ? n : { ok: false, error: `nem egész szám: "${raw}"` };
    }
    case 'currency': return parseCurrency(raw);
    case 'bool': return parseBool(raw);
    case 'enum': return parseEnum(raw, f.enumMap ?? {});
  }
}

export async function importTable(t: RawTable, opts: ImportOptions): Promise<ImportResult> {
  const def = ENTITIES[opts.entity];
  if (!def) throw new Error(`ismeretlen entitás: ${opts.entity}`);
  const tz = opts.tz ?? 'Europe/Budapest';
  const profile = profileColumns(t);
  let mapping = autoMap(def, profile, opts.savedMapping);

  // Optional AI suggestions only for columns the dictionary could not place, and only onto still-free fields.
  if (opts.suggest) {
    const unmapped = profile.filter((_, i) => mapping[i].source === 'none');
    if (unmapped.length) {
      const sug = await opts.suggest({ entity: def, unmapped });
      const used = new Set(mapping.map((m) => m.field).filter(Boolean));
      mapping = mapping.map((m, i) => {
        const f = sug[m.header];
        if (m.source !== 'none' || !f || used.has(f) || !def.fields.some((x) => x.name === f)) return m;
        if (!typeFits(def.fields.find((x) => x.name === f)!, profile[i])) return m;
        used.add(f);
        return { ...m, field: f, score: 0.5, source: 'ai' };
      });
    }
  }

  const mapped = new Set(mapping.map((m) => m.field).filter(Boolean) as string[]);
  const missingRequired = def.fields.filter((f) => f.required && !mapped.has(f.name)).map((f) => f.name);
  const base = { entity: def.entity, fingerprint: headerFingerprint(def.entity, t.headers), profile, mapping, missingRequired };
  if (missingRequired.length) {
    return { ...base, records: [], errors: [{ row: 0, message: `Hiányzó kötelező mező(k): ${missingRequired.join(', ')}. Az oszlopokat kézzel kell hozzárendelni.` }], duplicates: [], stats: { rows: t.rows.length, ok: 0, errors: t.rows.length, duplicates: 0 } };
  }

  // Coded columns: values the dictionary does not know may be translated by the AI (allowed codes only).
  const fields = def.fields.map((f) => ({ ...f, enumMap: f.enumMap ? { ...f.enumMap, ...(opts.savedValues?.[f.name] ?? {}) } : undefined }));
  if (opts.suggestValues) {
    for (const [col, m] of mapping.entries()) {
      const f = fields.find((x) => x.name === m.field);
      if (!f || f.type !== 'enum' || !f.enumMap) continue;
      const unknown = [...new Set(t.rows.map((r) => (r[col] ?? '').trim()).filter((v) => v && !parseEnum(v, f.enumMap!).ok))];
      if (!unknown.length || unknown.length > 60) continue;
      const allowed = [...new Set(Object.values(f.enumMap))];
      const got = await opts.suggestValues({ entity: def, field: f, header: m.header, values: unknown, allowed });
      const ok = Object.fromEntries(Object.entries(got).filter(([v, code]) => unknown.includes(v) && allowed.includes(code)));
      Object.assign(f.enumMap, ok);
      if (Object.keys(ok).length) mapping[col] = { ...m, aiValues: ok };
    }
  }

  const records: Record<string, unknown>[] = [];
  const errors: RowError[] = [];
  const duplicates: ImportResult['duplicates'] = [];
  const seen = new Map<string, string>(); // key → JSON of the record (to tell exact repeats from conflicts)
  t.rows.forEach((cells, ri) => {
    const row = ri + 1;
    const rec: Record<string, unknown> = {};
    const rowErrors: RowError[] = [];
    mapping.forEach((m, col) => {
      if (!m.field) return;
      const f = fields.find((x) => x.name === m.field)!;
      const raw = (cells[col] ?? '').trim();
      if (!raw) {
        if (f.required) rowErrors.push({ row, field: f.name, value: raw, message: `kötelező mező üres (${m.header})` });
        else rec[f.name] = f.type === 'bool' ? false : null;
        return;
      }
      const v = parseField(f, raw, profile[col].decimal, tz);
      if (v.ok) rec[f.name] = v.value;
      else rowErrors.push({ row, field: f.name, value: raw, message: `${m.header}: ${v.error}` });
    });
    // fields not present in the file at all
    for (const f of fields) if (!(f.name in rec) && !rowErrors.some((e) => e.field === f.name)) rec[f.name] = f.type === 'bool' ? true : null;
    if (rowErrors.length) {
      errors.push(...rowErrors);
      return;
    }
    if (def.entity === 'invoice_lines' && !rec.invoice_id) rec.invoice_id = `${rec.counterparty_id}|${rec.invoice_no}|${rec.issue_date}`;
    const key = def.key(rec);
    const json = JSON.stringify(rec);
    if (seen.has(key) || opts.existingKeys?.has(key)) {
      duplicates.push({ row, key, conflicting: seen.has(key) ? seen.get(key) !== json : false });
      return;
    }
    seen.set(key, json);
    records.push(rec);
  });
  const errRows = new Set(errors.map((e) => e.row)).size;
  return { ...base, records, errors, duplicates, stats: { rows: t.rows.length, ok: records.length, errors: errRows, duplicates: duplicates.length } };
}

/** Splits flat invoice-line records into invoice headers + lines (the DB shape). Header fields must agree across lines. */
export function splitInvoices(lines: Record<string, unknown>[], orgId: string) {
  const invoices = new Map<string, Record<string, unknown>>();
  const out: Record<string, unknown>[] = [];
  const conflicts: string[] = [];
  const H = ['direction', 'counterparty_type', 'counterparty_id', 'invoice_no', 'issue_date', 'service_date', 'currency', 'document_type', 'corrects_invoice_no'] as const;
  for (const l of lines) {
    const id = String(l.invoice_id);
    const head = Object.fromEntries(H.map((k) => [k, l[k] ?? null]));
    const prev = invoices.get(id);
    if (!prev) invoices.set(id, { id, org_id: orgId, source: 'import', extraction_confidence: '1.000', ...head, net_total: '0.00' });
    else if (H.some((k) => prev[k] !== head[k])) conflicts.push(id);
    const inv = invoices.get(id)!;
    inv.net_total = ((Math.round(Number(inv.net_total) * 100) + Math.round(Number(l.amount) * 100)) / 100).toFixed(2);
    out.push({ id: `${id}#${l.line_no}`, invoice_id: id, line_no: l.line_no, order_id: l.order_id, kind: l.kind, description: l.description ?? '', quantity: l.quantity ?? '1', unit_price: l.unit_price ?? l.amount, amount: l.amount });
  }
  // A negative invoice is a credit note even when the export has no document type column.
  for (const inv of invoices.values()) if (!inv.document_type) inv.document_type = Number(inv.net_total) < 0 ? 'credit_note' : 'invoice';
  return { invoices: [...invoices.values()], invoice_lines: out, conflicts };
}
