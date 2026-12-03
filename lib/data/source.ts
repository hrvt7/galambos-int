// Loads the reconciliation inputs: from Supabase (schema gongyoleg) when configured, else from the generator.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { generate } from '../../scripts/generate';
import type { DataSource } from '../agent/tools';
import type { InjectedError, Movement, TypeAlias, WashRun } from '../types';

export interface LoadedData {
  source: DataSource; // statement is filled in later from the uploaded file
  aliases: TypeAlias[];
  injected: InjectedError[];
  origin: 'supabase' | 'generator';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function supabase(): SupabaseClient<any, "gongyoleg", "gongyoleg"> | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { db: { schema: 'gongyoleg' }, auth: { persistSession: false } });
}

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(`Supabase: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

export async function loadData(customerId: string): Promise<LoadedData> {
  const db = supabase();
  if (!db) {
    const ds = generate();
    return {
      source: { customerId, opening: ds.opening, movements: ds.movements, washRuns: ds.washRuns, statement: ds.statement },
      aliases: (await import('../masterdata')).ALIASES,
      injected: ds.injected,
      origin: 'generator',
    };
  }

  type MRow = { id: string; customer_id: string; date: string; kind: Movement['kind']; type_code: string; qty: number; doc_no: string | null };
  type WRow = { id: string; customer_id: string; date: string; machine: string; type_code: string; washed_qty: number; rejected_qty: number };
  const [movements, washRuns, opening, aliases, injected] = await Promise.all([
    all<MRow>((a, b) => db.from('movements').select('*').eq('customer_id', customerId).order('date').order('id').range(a, b)),
    all<WRow>((a, b) => db.from('wash_runs').select('*').eq('customer_id', customerId).order('date').range(a, b)),
    db.from('opening_balances').select('type_code, qty').eq('customer_id', customerId),
    db.from('type_aliases').select('customer_id, alias_code, type_code, status').eq('customer_id', customerId),
    db.from('injected_errors').select('class, type_code, qty, doc_no').eq('customer_id', customerId),
  ]);
  for (const r of [opening, aliases, injected]) if (r.error) throw new Error(`Supabase: ${r.error.message}`);

  return {
    origin: 'supabase',
    source: {
      customerId,
      opening: Object.fromEntries((opening.data ?? []).map((o) => [o.type_code, o.qty])),
      movements: movements.map((m) => ({ id: m.id, customerId: m.customer_id, date: m.date, kind: m.kind, typeCode: m.type_code, qty: m.qty, docNo: m.doc_no ?? undefined })),
      washRuns: washRuns.map((w) => ({ id: w.id, customerId: w.customer_id, date: w.date, machine: w.machine, typeCode: w.type_code, washedQty: w.washed_qty, rejectedQty: w.rejected_qty }) satisfies WashRun),
      statement: { customerId, periodFrom: '', periodTo: '', summary: [], details: [] },
    },
    aliases: (aliases.data ?? []).map((a) => ({ customerId: a.customer_id, aliasCode: a.alias_code, typeCode: a.type_code, status: a.status })),
    injected: (injected.data ?? []).map((e) => ({ class: e.class, typeCode: e.type_code, qty: e.qty, docNo: e.doc_no ?? undefined })),
  };
}
