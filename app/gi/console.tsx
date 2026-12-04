'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConfirmedSource, ConsolePayload, FileReport, RunEvent, SourceProposal } from '../../lib/gi/service';
import MappingReview from './review';
import { FlowGraph, type FlowEdge, type FlowNode, type NodeState } from './flow';
import AskPanel from './ask';

type A = ConsolePayload['anomalies'][number];
type Tab = 'overview' | 'anomalies' | 'import' | 'eval';
type Phase = 'idle' | 'proposing' | 'review' | 'running' | 'done';

const eur = (n: number) => `${Math.round(n).toLocaleString('hu-HU')} €`;
const num = (n: number) => n.toLocaleString('hu-HU');
const money = (n: number | null, cur: string | null) =>
  n == null ? '–' : cur === 'HUF' ? `${Math.round(n).toLocaleString('hu-HU')} Ft` : cur === 'EUR' ? `${n.toLocaleString('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : n.toLocaleString('hu-HU');
const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')}%`;
const GROUPS = ['bevétel', 'költség', 'kockázat', 'működés'] as const;
const GROUP_LABEL: Record<string, string> = { bevétel: 'Elmaradt bevétel', költség: 'Túlfizetett költség', kockázat: 'Kockázat', működés: 'Működés' };
const SEV = ['high', 'medium', 'low'] as const;
const SEV_LABEL: Record<string, string> = { high: 'Magas', medium: 'Közepes', low: 'Alacsony' };
const TABLE_LABEL: Record<string, string> = {
  transport_orders: 'Megbízás', invoice_lines: 'Számlasor', invoices: 'Számla', shipment_events: 'GPS-esemény', documents: 'Dokumentum',
  tariffs: 'Tarifa', warehouse_movements: 'Raktármozgás', cost_items: 'Költségtétel', locations: 'Telephely',
};
const HIDE = new Set(['org_id', 'import_id', 'source', 'extraction_confidence', 'confidence', 'lat', 'lon']);
const SRC_DEFAULT = ['Megbízások', 'Telematika', 'CMR / POD', 'Számlák', 'Költségek', 'Raktár'];
const SRC_LABEL: Record<string, string> = { transport_orders: 'Megbízások', shipment_events: 'Telematika', documents: 'CMR / POD', invoice_lines: 'Számlák', cost_items: 'Költségek', warehouse_movements: 'Raktár' };
const clock = () => new Date().toLocaleTimeString('hu-HU', { hour12: false });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Live {
  sources: { label: string; file?: string; rows?: number; state: NodeState }[];
  load: NodeState; rules: NodeState; findings: NodeState; priority: NodeState;
  rows: number; rejected: number; dups: number;
  byType?: ConsolePayload['byType'];
}
const emptyLive = (): Live => ({ sources: SRC_DEFAULT.map((label) => ({ label, state: 'idle' })), load: 'idle', rules: 'idle', findings: 'idle', priority: 'idle', rows: 0, rejected: 0, dups: 0 });

export default function Console() {
  const [data, setData] = useState<ConsolePayload | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [live, setLive] = useState<Live>(emptyLive);
  const [log, setLog] = useState<{ t: string; m: string; k?: 'ok' | 'warn' | 'err' }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [sel, setSel] = useState<A | null>(null);
  const [group, setGroup] = useState<string>('all');
  const [sev, setSev] = useState<string>('all');
  const [type, setType] = useState<string>('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Record<string, 'task' | 'dismissed'>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File[]>([]);
  const [review, setReview] = useState<{ sources: SourceProposal[]; ai: boolean; entities: Record<string, string> } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const keyOf = (a: A) => `${a.type}|${a.ref_id}`;
  const say = (m: string, k?: 'ok' | 'warn' | 'err') => setLog((l) => [...l, { t: clock(), m, k }]);

  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' }); }, [log]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab, phase]);

  /** Upload step 1: send the files for a mapping proposal; nothing is imported yet. */
  async function propose(files: File[], entities: Record<string, string> = {}) {
    const total = files.reduce((s, f) => s + f.size, 0);
    if (total > 4 * 1024 * 1024) { setErr(`A kiválasztott fájlok együtt ${(total / 1024 / 1024).toFixed(1).replace('.', ',')} MB; legfeljebb 4 MB tölthető fel egyszerre.`); return; }
    setPicked(files); setErr(null); setPhase('proposing');
    if (!Object.keys(entities).length) { setLog([]); say(`${files.length} fájl beolvasása · oszlopok felismerése (szótár, majd AI a többire)`); }
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    fd.set('entities', JSON.stringify(entities));
    try {
      const res = await fetch('/api/gi/propose', { method: 'POST', body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      setReview({ sources: j.sources, ai: j.ai, entities });
      const aiCols = (j.sources as SourceProposal[]).reduce((n, s) => n + s.columns.filter((c) => c.from === 'ai').length, 0);
      say(`${j.sources.length} forrás · ${aiCols} AI-javaslat jóváhagyásra vár`, aiCols ? 'warn' : 'ok');
      setPhase('review');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e)); setPhase('idle');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function run(mode: 'demo-files' | 'upload', confirmed?: Record<string, ConfirmedSource>) {
    setPhase('running'); setErr(null); setSel(null); setData(null); setLive(emptyLive()); setStatus({}); setReview(null);
    if (mode === 'demo-files') setLog([]);
    say(mode === 'demo-files' ? 'Agent indul · 6 demó export: fuvarszervező, telematika, archívum, számlázó, költségek, raktár' : 'Hozzárendelés jóváhagyva · agent indul a feltöltött exportokkal');
    const fd = new FormData();
    fd.set('mode', mode);
    if (mode === 'upload') {
      for (const f of picked) fd.append('files', f);
      fd.set('confirmed', JSON.stringify(confirmed ?? {}));
    }
    const queue: RunEvent[] = [];
    let finished = false;
    // Presentation pacing only: every event is real, revealed at a readable rhythm.
    const pacer = (async () => {
      while (!finished || queue.length) {
        const e = queue.shift();
        if (!e) { await sleep(60); continue; }
        await apply(e);
        await sleep(e.t === 'file' ? 380 : 220);
      }
    })();
    try {
      const res = await fetch('/api/gi/run', { method: 'POST', body: fd });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? res.statusText);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) queue.push(JSON.parse(line));
        }
      }
    } catch (e) {
      queue.push({ t: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      finished = true;
      await pacer;
    }
  }

  async function apply(e: RunEvent) {
    if (e.t === 'start') {
      setLive((l) => ({ ...l, sources: e.files.map((f, i) => ({ label: SRC_DEFAULT[i] ?? f, file: f, state: 'run' as NodeState })) }));
      say(`${e.files.length} fájl beérkezett: ${e.files.join(', ')}`);
    } else if (e.t === 'file') {
      const r: FileReport = e.report;
      setLive((l) => {
        const sources = l.sources.map((s) => (s.file === r.file ? { ...s, label: SRC_LABEL[r.entity] ?? r.entityLabel, rows: r.stats.rows, state: 'done' as NodeState } : s));
        return { ...l, sources, load: 'run', rows: l.rows + r.stats.rows, rejected: l.rejected + r.stats.errors, dups: l.dups + r.stats.duplicates };
      });
      const mapped = r.mapping.filter((m) => m.field).length;
      say(`${r.file} → ${r.entityLabel} · ${mapped}/${r.mapping.length} oszlop felismerve · ${num(r.stats.ok)} sor betöltve`, 'ok');
      if (r.stats.errors) say(`${r.file}: ${r.stats.errors} hibás sor visszautasítva (pl. ${r.errors[0]?.message ?? ''})`, 'warn');
      if (r.stats.duplicates) say(`${r.file}: ${r.stats.duplicates} duplikált sor kiszűrve`, 'warn');
      if (r.missingRequired.length) say(`${r.file}: hiányzó kötelező oszlop: ${r.missingRequired.join(', ')}`, 'err');
    } else if (e.t === 'rules') {
      setLive((l) => ({ ...l, load: 'done', rules: 'run' }));
      say('12 ellenőrzés fut: számla ↔ megbízás ↔ GPS ↔ CMR ↔ tarifa ↔ raktár');
      await sleep(700);
      setLive((l) => ({ ...l, rules: 'done', findings: 'run', byType: e.byType }));
      for (const b of e.byType.slice(0, 6)) say(`${b.label}: ${b.count} db${b.exposureEur ? ` · ${eur(b.exposureEur)}` : ''}`);
      say(`Ellenőrzések kész · ${e.ms} ms`, 'ok');
    } else if (e.t === 'done') {
      setLive((l) => ({ ...l, findings: 'done', priority: 'run' }));
      await sleep(500);
      setLive((l) => ({ ...l, priority: 'done' }));
      say(`Kész · ${e.payload.totals.anomalies} eltérés, ebből ${e.payload.totals.high} magas prioritású · visszanyerhető ${eur(e.payload.totals.recoverableEur)}`, 'ok');
      await sleep(1100);
      setData(e.payload); setTab('overview'); setPhase('done'); setGroup('all'); setSev('all'); setType('all');
    } else if (e.t === 'error') {
      setErr(e.message); setPhase('idle'); say(e.message, 'err');
    }
  }

  const list = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.anomalies.filter((a) => (group === 'all' || a.group === group) && (sev === 'all' || a.severity === sev) && (type === 'all' || a.type === type) && (!needle || `${a.title} ${a.counterparty} ${a.ref_id}`.toLowerCase().includes(needle)));
  }, [data, group, sev, type, q]);

  const openList = (g: string, s: string) => { setGroup(g); setSev(s); setType('all'); setSel(null); setTab('anomalies'); };
  const open = (a: A) => { setGroup('all'); setSev('all'); setType('all'); setSel(a); setTab('anomalies'); };

  // ---- graph model: live run, or the finished result ----
  const graph = useMemo(() => {
    const done = !!data;
    const sources = done ? data!.flow.sources.map((s) => ({ label: s.label, rows: s.rows as number | undefined, state: 'done' as NodeState })) : live.sources;
    const nodes: FlowNode[] = sources.map((s, i) => ({ id: `s${i}`, col: 0, label: s.label, value: s.rows != null ? `${num(s.rows)} sor` : '…', state: s.state }));
    const L = done ? data!.flow.load : { rows: live.rows, ok: live.rows - live.rejected - live.dups, rejected: live.rejected, duplicates: live.dups };
    nodes.push({ id: 'load', col: 1, label: 'Betöltés és tisztítás', value: `${num(L.ok)} sor`, sub: `${L.rejected} hibás · ${L.duplicates} duplikált kiszűrve`, state: done ? 'done' : live.load, tone: 'accent' });
    const total = done ? data!.totals.anomalies : (live.byType ?? []).reduce((s, b) => s + b.count, 0);
    nodes.push({ id: 'rules', col: 2, label: '12 ellenőrzés', value: done || live.rules === 'done' ? `${total} eltérés` : '…', sub: done ? `${eur(data!.totals.exposureEur)} érintett összeg` : 'számla · GPS · CMR · tarifa', state: done ? 'done' : live.rules, tone: 'accent' });
    const groups = GROUPS.map((g) => {
      const fromData = data?.flow.groups.find((x) => x.group === g);
      const types = (live.byType ?? []).filter((b) => b.group === g);
      return { g, count: fromData?.count ?? types.reduce((s, b) => s + b.count, 0), exp: fromData?.exposureEur ?? types.reduce((s, b) => s + b.exposureEur, 0) };
    });
    groups.forEach((x) => nodes.push({ id: `g-${x.g}`, col: 3, label: GROUP_LABEL[x.g], value: `${x.count} db`, sub: x.exp ? eur(x.exp) : 'nem pénzbeli', state: done ? 'done' : live.findings, tone: x.g === 'bevétel' ? 'accent' : 'plain', onClick: done ? () => openList(x.g, 'all') : undefined }));
    SEV.forEach((s) => nodes.push({ id: `p-${s}`, col: 4, label: SEV_LABEL[s], value: done ? `${data!.flow.severity[s]} db` : '…', state: done ? 'done' : live.priority, tone: s, onClick: done ? () => openList('all', s) : undefined }));
    const edges: FlowEdge[] = [];
    sources.forEach((s, i) => edges.push({ from: `s${i}`, to: 'load', weight: s.rows ?? 1 }));
    edges.push({ from: 'load', to: 'rules', weight: L.ok || 1 });
    groups.forEach((x) => edges.push({ from: 'rules', to: `g-${x.g}`, weight: x.count || 1 }));
    if (data) {
      for (const g of GROUPS) for (const s of SEV) {
        const n = data.anomalies.filter((a) => a.group === g && a.severity === s).length;
        if (n) edges.push({ from: `g-${g}`, to: `p-${s}`, weight: n });
      }
    } else GROUPS.forEach((g) => SEV.forEach((s) => edges.push({ from: `g-${g}`, to: `p-${s}`, weight: 1 })));
    return { nodes, edges };
  }, [data, live]);

  const agentState = phase === 'running' || phase === 'proposing' ? 'dolgozik' : phase === 'review' ? 'jóváhagyásra vár' : data ? 'kész' : 'készenlétben';
  const onRef = (ref: string) => {
    if (!data) return;
    const a = data.anomalies.find((x) => `${x.type}:${x.ref_id}` === ref);
    if (a) return open(a);
    setGroup('all'); setSev('all'); setType('all'); setSel(null); setQ(ref); setTab('anomalies');
  };
  const reset = () => { setData(null); setPhase('idle'); setLive(emptyLive()); setLog([]); };

  return (
    <div className="gx">
      <aside className="gx-rail" aria-label="Navigáció">
        <div className="gx-logo" aria-hidden><span>GI</span></div>
        {data && phase === 'done' && ([['overview', 'Áttekintés', IconGrid], ['anomalies', 'Eltérések', IconList], ['import', 'Adatbetöltés', IconFile], ['eval', 'Mérés', IconTarget]] as const).map(([k, l, I]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} aria-label={l} title={l}><I /></button>
        ))}
      </aside>

      <div className="gx-main">
        <header className="gx-top">
          <div className="gx-title">
            <h1>Galambos Intelligence</h1>
            <span className="crumb">/ {data ? data.org.replace(' (szintetikus demóadat)', '') : 'Nordvia Logisztika Kft.'}<em>szintetikus demóadat</em></span>
          </div>
          {data && phase === 'done' && (
            <nav className="gx-seg" aria-label="Nézetek">
              {([['overview', 'Áttekintés'], ['anomalies', 'Eltérések'], ['import', 'Adatbetöltés'], ['eval', 'Mérés']] as [Tab, string][]).map(([k, l]) => (
                <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{k === 'anomalies' && <b>{data.totals.anomalies}</b>}</button>
              ))}
            </nav>
          )}
          <div className="gx-agent">
            <span className={`pill ${phase}`}><i />Agent · {agentState}</span>
            {data && phase === 'done' && <button className="gx-btn ghost sm" onClick={reset}>Új elemzés</button>}
          </div>
        </header>

        {phase !== 'done' && (
          <section className="gx-run">
            <div className="gx-run-head">
              <div>
                <p className="eyebrow">Fuvar · számla · telematika · raktár</p>
                <h2>Hol folyik el a pénz a rendszereid között?</h2>
                <p className="lede">A megbízás a fuvarszervezőben van, a várakozás a telematikában, a számla a számlázóban, a CMR az archívumban, a göngyöleg a raktárban. Az agent összeveti őket, és tételesen, euróban, bizonyítékkal megmutatja, ami elveszik.</p>
              </div>
              <div className="gx-actions">
                <button className="gx-btn primary" disabled={phase !== 'idle'} onClick={() => run('demo-files')}><IconPlay /> Demó exportok elemzése</button>
                <label className={`gx-btn ghost ${phase !== 'idle' ? 'off' : ''}`}>
                  <IconUpload /> {phase === 'proposing' ? 'Oszlopok felismerése…' : 'Saját exportok feltöltése'}
                  <input ref={fileRef} type="file" multiple accept=".csv,.txt,.xlsx" disabled={phase !== 'idle'} onChange={() => fileRef.current?.files?.length && propose(Array.from(fileRef.current.files))} />
                </label>
              </div>
            </div>
            {review && (phase === 'review' || phase === 'proposing') ? (
              <MappingReview
                sources={review.sources} ai={review.ai} busy={phase === 'proposing'}
                onConfirm={(c) => run('upload', c)}
                onCancel={() => { setReview(null); setPhase('idle'); say('Feltöltés megszakítva, semmi nem töltődött be.'); }}
                onEntity={(source, entity) => propose(picked, { ...review.entities, [source]: entity })}
              />
            ) : (
              <div className={`gx-panel flowpanel ${phase}`}><FlowGraph nodes={graph.nodes} edges={graph.edges} /></div>
            )}
            <div className="gx-panel term" ref={logRef} aria-live="polite">
              <div className="term-h"><span /><span /><span /><em>agent-napló</em></div>
              {log.length === 0 && <p className="muted">Válassz adatforrást. Az agent lépésről lépésre itt naplózza, mit csinál.</p>}
              {log.map((l, i) => <div key={i} className={`ln ln-${l.k ?? 'info'}`}><time>{l.t}</time><span>{l.m}</span></div>)}
            </div>
            {err && <p className="gx-err">{err}</p>}
          </section>
        )}

        {data && phase === 'done' && tab === 'overview' && (
          <section className="gx-ov">
            <div className="gx-kpis">
              <Kpi accent k="Visszanyerhető pénz" v={eur(data.totals.recoverableEur)} s="ki nem számlázott bevétel + túlfizetett költség" />
              <Kpi k="Kockázatban" v={eur(data.totals.exposureEur - data.totals.recoverableEur - data.totals.creditNoteEur)} s="hiányzó POD, göngyöleg, költségnövekedés · becsült" />
              <Kpi k="Magas prioritás" v={`${data.totals.high}`} s={`${data.totals.anomalies} eltérésből`} bar={[data.flow.severity.high, data.flow.severity.medium, data.flow.severity.low]} />
              <Kpi k="Feldolgozott sor" v={num(data.totals.rows)} s={`${data.source === 'import' ? `beolvasás ${(data.timing.importMs / 1000).toFixed(1).replace('.', ',')} mp · ` : ''}elemzés ${data.timing.rulesMs} ms`} />
            </div>
            {data.unchecked.total > 0 && (
              <div className="gx-note warn" role="status">
                <b>{num(data.unchecked.total)} sor nem ellenőrizhető.</b> Ezeknél a „nincs eltérés” nem azt jelenti, hogy rendben vannak.
                <ul>{data.unchecked.byReason.map((r) => <li key={r.reason}><b>{r.label}</b> · {num(r.count)} sor (pl. {r.examples.slice(0, 3).join(', ')}). {r.detail}</li>)}</ul>
              </div>
            )}
            {data.totals.creditNoteEur > 0 && (
              <div className="gx-note" role="status">
                <b>Jóváírandó a vevőknek: {eur(data.totals.creditNoteEur)}.</b> Saját, kétszer kiállított vevői számlák. Ez nem visszanyerhető pénz, ezért nincs benne a fenti összegben.
              </div>
            )}
            <div className="gx-panel flowpanel done">
              <div className="ph"><h3>Elemzési folyamat</h3><span className="muted">Kattints egy csoportra vagy prioritásra</span></div>
              <FlowGraph nodes={graph.nodes} edges={graph.edges} />
            </div>
            <div className="gx-two">
              <div className="gx-panel">
                <div className="ph"><h3>Hol folyik el a pénz</h3></div>
                <ul className="gx-bars">
                  {data.byType.map((b) => (
                    <li key={b.type}>
                      <button onClick={() => { setType(b.type); setGroup('all'); setSev('all'); setSel(null); setTab('anomalies'); }}>
                        <span className="l">{b.label}<em>{b.count} db</em></span>
                        <span className="bar"><span className={`g-${b.group}`} style={{ width: `${Math.max(1.5, (b.exposureEur / Math.max(1, data.byType[0].exposureEur)) * 100)}%` }} /></span>
                        <span className="n">{b.exposureEur ? eur(b.exposureEur) : '—'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="gx-panel">
                <div className="ph"><h3>Az agent javaslata</h3></div>
                {data.insights.map((i) => <div key={i.title} className="gx-insight"><b>{i.title}</b><p>{i.detail}</p></div>)}
                <p className="eyebrow" style={{ marginTop: 18 }}>Első öt teendő</p>
                <ol className="gx-top5">
                  {data.anomalies.filter((a) => (a.group === 'bevétel' || a.group === 'költség') && a.type !== 'cost_increase').slice(0, 5).map((a) => (
                    <li key={keyOf(a)}><button onClick={() => open(a)}><span>{a.title}</span><b>{eur(a.exposure_eur)}</b></button></li>
                  ))}
                </ol>
              </div>
            </div>
          </section>
        )}

        {data && phase === 'done' && tab === 'anomalies' && (
          <section className="gx-split">
            <div className="gx-listwrap">
              <div className="gx-filters">
                <div className="chips">
                  {['all', ...GROUPS].map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => { setGroup(g); setType('all'); }}>{g === 'all' ? 'Mind' : GROUP_LABEL[g]}</button>)}
                </div>
                <div className="chips">
                  {['all', ...SEV].map((s) => <button key={s} className={`sv ${s} ${sev === s ? 'on' : ''}`} onClick={() => setSev(s)}>{s === 'all' ? 'Minden prioritás' : SEV_LABEL[s]}</button>)}
                </div>
                <div className="row">
                  <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Típus">
                    <option value="all">Minden típus</option>
                    {data.byType.map((b) => <option key={b.type} value={b.type}>{b.label} ({b.count})</option>)}
                  </select>
                  <input placeholder="Keresés: fuvarszám, partner…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Keresés" />
                </div>
              </div>
              <div className="gx-table">
                <table>
                  <thead><tr><th>Prioritás</th><th>Eltérés</th><th>Partner</th><th className="r">Kitettség</th></tr></thead>
                  <tbody>
                    {list.map((a) => (
                      <tr key={keyOf(a)} tabIndex={0} className={`${sel && keyOf(sel) === keyOf(a) ? 'on' : ''} ${status[keyOf(a)] ?? ''}`}
                        onKeyDown={(ev) => { if (ev.key === 'Enter') setSel(a); }}
                        onClick={() => { setSel(a); if (window.innerWidth < 1050) setTimeout(() => document.querySelector('.gx-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); }}>
                        <td><span className={`sev ${a.severity}`}>{SEV_LABEL[a.severity]}</span></td>
                        <td><div className="t">{a.title}</div><div className="sub">{a.label}</div></td>
                        <td className="sub">{a.counterparty}</td>
                        <td className="r mono">{a.exposure_eur ? eur(a.exposure_eur) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {list.length === 0 && <p className="muted pad">Nincs a szűrésnek megfelelő tétel.</p>}
              </div>
            </div>
            <aside className={`gx-detail ${sel ? 'has' : ''}`}>
              {!sel && <p className="muted">Válassz egy tételt: itt látod, miből számolta az agent, és mi a teendő.</p>}
              {sel && <Detail key={keyOf(sel)} a={sel} rows={data.evidenceRows} status={status[keyOf(sel)]} onStatus={(s) => setStatus({ ...status, [keyOf(sel)]: s })} />}
            </aside>
          </section>
        )}

        {data && phase === 'done' && tab === 'import' && (
          <section className="gx-import">
            {data.files.map((f) => (
              <div key={f.file} className="gx-panel">
                <div className="ph"><h3><span className="mono">{f.file}</span> <span className="muted">→ {f.entityLabel}</span></h3><span className="muted mono">{f.ms} ms</span></div>
                <div className="gx-stat">
                  <span><b>{num(f.stats.rows)}</b> sor</span>
                  <span className="ok"><b>{num(f.stats.ok)}</b> betöltve</span>
                  <span className="bad"><b>{f.stats.errors}</b> hibás sor visszautasítva</span>
                  <span className="dup"><b>{f.stats.duplicates}</b> duplikált sor kiszűrve</span>
                </div>
                {f.missingRequired.length > 0 && <p className="gx-err">Hiányzó kötelező oszlop: {f.missingRequired.join(', ')}</p>}
                <div className="gx-map">
                  {f.mapping.map((m) => (
                    <div key={m.header} className={m.field ? '' : 'skip'}>
                      <span>{m.header}</span><i>→</i><span className="mono">{m.field ?? 'kihagyva'}</span>
                      {m.field && <em className={`src ${m.source}`}>{{ dictionary: 'szótár', saved: 'mentett', ai: 'AI-javaslat', manual: 'kézi', none: '' }[m.source]}</em>}
                      {m.aiValues && <small className="aiv">AI-értékek: {Object.entries(m.aiValues).slice(0, 4).map(([v, c]) => `${v} → ${c}`).join(' · ')}{Object.keys(m.aiValues).length > 4 ? ` · +${Object.keys(m.aiValues).length - 4}` : ''}</small>}
                    </div>
                  ))}
                </div>
                {f.errors.length > 0 && (
                  <details>
                    <summary>Visszautasított sorok (első {f.errors.length})</summary>
                    <ul className="gx-errs">{f.errors.map((e, i) => <li key={i}><span className="mono">{e.row}. sor</span> {e.message}</li>)}</ul>
                  </details>
                )}
              </div>
            ))}
          </section>
        )}

        {data && phase === 'done' && tab === 'eval' && (
          <section className="gx-panel">
            <div className="ph"><h3>Mérés a beültetett hibákon</h3></div>
            {!data.evaluation && <p className="muted">Saját feltöltött adatnál nincs előre ismert helyes válasz, ezért itt nincs mérés.</p>}
            {data.evaluation && (
              <>
                <p className="muted">A szintetikus adatba előre ismert helyekre {data.evaluation.total.expected} hibát rejtettünk, mellé jogos, de gyanúsan hasonló eseteket. Ez a gépezet helyességét méri, nem éles adaton elért eredmény.</p>
                <div className="gx-kpis small">
                  <Kpi k="Megtalálva" v={`${data.evaluation.total.truePositives} / ${data.evaluation.total.expected}`} />
                  <Kpi k="Téves riasztás" v={`${data.evaluation.total.found - data.evaluation.total.truePositives}`} />
                  <Kpi k="Precision" v={pct(data.evaluation.total.precision)} />
                  <Kpi k="Recall" v={pct(data.evaluation.total.recall)} />
                </div>
                <div className="gx-table plain">
                  <table>
                    <thead><tr><th>Típus</th><th className="r">Elrejtve</th><th className="r">Jelezve</th><th className="r">Helyes</th><th className="r">Precision</th><th className="r">Recall</th></tr></thead>
                    <tbody>
                      {data.evaluation.byType.map((s) => (
                        <tr key={s.type}><td>{data.byType.find((b) => b.type === s.type)?.label ?? s.type}</td><td className="r mono">{s.expected}</td><td className="r mono">{s.found}</td><td className="r mono">{s.truePositives}</td><td className="r mono">{pct(s.precision)}</td><td className="r mono">{pct(s.recall)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
      </div>
      {data && phase === 'done' && data.evaluation && <AskPanel onRef={onRef} />}
    </div>
  );
}

function Kpi({ k, v, s, accent, bar }: { k: string; v: string; s?: string; accent?: boolean; bar?: number[] }) {
  const total = bar ? bar.reduce((a, b) => a + b, 0) || 1 : 1;
  return (
    <div className={`kpi ${accent ? 'accent' : ''}`}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {bar && <div className="kbar">{bar.map((b, i) => <span key={i} style={{ width: `${(b / total) * 100}%` }} />)}</div>}
      {s && <div className="s">{s}</div>}
    </div>
  );
}

function Detail({ a, rows, status, onStatus }: { a: A; rows: ConsolePayload['evidenceRows']; status?: 'task' | 'dismissed'; onStatus: (s: 'task' | 'dismissed') => void }) {
  return (
    <div className="gx-det">
      <div className="head"><span className={`sev ${a.severity}`}>{SEV_LABEL[a.severity]}</span><span className="muted">{a.label}</span></div>
      <h3>{a.title}</h3>
      <p className="exp">{a.explanation}</p>
      {(a.expected_value != null || a.actual_value != null) && a.currency && (
        <div className="figs">
          <div><span>Várt</span><b>{money(a.expected_value, a.currency)}</b></div>
          <div><span>Tényleges</span><b>{money(a.actual_value, a.currency)}</b></div>
          <div className="d"><span>Különbség</span><b>{money(a.difference, a.currency)}</b></div>
        </div>
      )}
      <div className="figs two">
        <div><span>Kitettség</span><b>{a.exposure_eur ? eur(a.exposure_eur) : '—'}</b></div>
        <div><span>Bizonyosság</span><b>{Math.round(a.confidence * 100)}%</b></div>
      </div>
      <div className="act"><span>Javasolt lépés</span><p>{a.recommended_action}</p></div>
      <h4>Bizonyíték · {a.evidence.length} forrássor</h4>
      <ol className="ev">
        {a.evidence.map((e, i) => {
          const row = rows[`${e.source_table}:${e.source_id}`];
          return (
            <li key={i}>
              <details>
                <summary><span className="tbl">{TABLE_LABEL[e.source_table] ?? e.source_table}</span><span className="mono">{e.source_id}</span>{e.field && <em>{e.field}</em>}{e.note && <em>{e.note}</em>}</summary>
                {row ? (
                  <dl>{Object.entries(row).filter(([k, v]) => !HIDE.has(k) && v !== null && v !== '').map(([k, v]) => <div key={k} className={k === e.field ? 'hl' : ''}><dt>{k}</dt><dd>{Array.isArray(v) ? v.join(', ') || '–' : String(v)}</dd></div>)}</dl>
                ) : <p className="muted">A forrássor nem érhető el ebben a nézetben.</p>}
              </details>
            </li>
          );
        })}
      </ol>
      <div className="btns">
        <button className={status === 'task' ? 'on' : ''} onClick={() => onStatus('task')}>{status === 'task' ? '✓ Feladatként kiadva' : 'Feladatként kiadom'}</button>
        <button className={`ghost ${status === 'dismissed' ? 'on' : ''}`} onClick={() => onStatus('dismissed')}>{status === 'dismissed' ? 'Elvetve' : 'Elvetem'}</button>
      </div>
    </div>
  );
}

const ico = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
function IconGrid() { return <svg {...ico}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>; }
function IconList() { return <svg {...ico}><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>; }
function IconFile() { return <svg {...ico}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>; }
function IconTarget() { return <svg {...ico}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" /></svg>; }
function IconPlay() { return <svg {...ico} width={15} height={15}><path d="M7 5l12 7-12 7z" fill="currentColor" /></svg>; }
function IconUpload() { return <svg {...ico} width={15} height={15}><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>; }
