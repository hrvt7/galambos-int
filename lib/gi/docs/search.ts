// Keyword search over document sections (BM25). Deterministic, in memory, no external service.
// Hungarian is handled by folding accents and matching on word stems (first 6 letters), which is enough for
// contract vocabulary ("várakozás", "várakozási", "várakozásért" → one stem).
// When the documents move into Postgres this function is replaced by one SQL function that merges full-text
// and pgvector results; the callers only depend on the returned shape.
import type { Section } from './contracts';

const STOP = new Set(['a', 'az', 'es', 'vagy', 'hogy', 'is', 'egy', 'nem', 'ha', 'mint', 'meg', 'ki', 'be', 'el', 'fel', 'le', 'van', 'volt', 'lesz', 'mi', 'mit', 'mely', 'melyik', 'mennyi', 'milyen', 'kell', 'szerint', 'alapjan', 'ami', 'ez', 'azt', 'ezt', 'de', 'csak', 'meg']);
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export function terms(text: string): string[] {
  return fold(text).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (/^\d+$/.test(w) ? w : w.slice(0, 6)));
}

export interface SearchIndex {
  sections: Section[];
  tf: Map<string, number>[];
  len: number[];
  df: Map<string, number>;
  avgLen: number;
}
export function buildIndex(sections: Section[]): SearchIndex {
  const tf: Map<string, number>[] = [];
  const len: number[] = [];
  const df = new Map<string, number>();
  for (const s of sections) {
    // the section title counts twice: a hit in the heading is a strong signal
    const ts = terms(`${s.section_title} ${s.section_title} ${s.document_kind} ${s.text}`);
    const m = new Map<string, number>();
    for (const t of ts) m.set(t, (m.get(t) ?? 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    tf.push(m);
    len.push(ts.length);
  }
  return { sections, tf, len, df, avgLen: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length) };
}

export interface Hit { section: Section; score: number }
export function search(ix: SearchIndex, query: string, opts: { partnerIds?: string[] | null; documentId?: string; limit?: number } = {}): Hit[] {
  const q = [...new Set(terms(query))];
  const N = ix.sections.length;
  const k1 = 1.4, b = 0.75;
  const hits: Hit[] = [];
  ix.sections.forEach((s, i) => {
    if (opts.documentId && s.document_id !== opts.documentId) return;
    if (opts.partnerIds && !(s.partner_id && opts.partnerIds.includes(s.partner_id))) return;
    let score = 0;
    for (const t of q) {
      const f = ix.tf[i].get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - (ix.df.get(t) ?? 0) + 0.5) / ((ix.df.get(t) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * ix.len[i]) / ix.avgLen)));
    }
    if (score > 0) hits.push({ section: s, score });
  });
  hits.sort((a, b2) => b2.score - a.score || a.section.ref.localeCompare(b2.section.ref));
  return hits.slice(0, opts.limit ?? 5);
}
