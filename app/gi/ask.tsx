'use client';
// "Kérdezd az agentet" – the management assistant panel. Streams tool steps, then a verified answer.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssistantEvent, DocSource } from '../../lib/gi/assistant/assistant';

const TOOL_LABEL: Record<string, string> = {
  get_overview: 'áttekintés', find_anomalies: 'eltérések szűrése', get_anomaly: 'eltérés részletei', partner_profile: 'partnerprofil',
  search_documents: 'keresés a szerződésekben', get_document: 'dokumentum megnyitása', margin_ranking: 'fedezet-rangsor', order_details: 'fuvar adatai', site_waiting: 'várakozás telephelyenként', ellenőrzés: 'ellenőrzés',
};
const SUGGEST = [
  'Mennyi pénzt tudunk visszaszerezni, és hol kezdjük?',
  'Mennyit veszítünk az S07 alvállalkozón?',
  'Melyik ügyfélen a legkisebb a fedezet?',
  'Hol várnak a legtöbbet a sofőrjeink lerakáskor?',
  'Mi történt az ORD-2026-00728 fuvarral?',
  'Mit mond az S07 szerződése a pótdíjakról?',
];
interface Turn {
  q: string;
  steps: { tool: string; summary: string }[];
  answer?: string;
  cited?: string[];
  sources?: DocSource[];
  unverified?: string[];
  rejected?: string[];
  corrected?: boolean;
  error?: string;
  busy: boolean;
}
const REF = /([a-z_]+:[A-Z0-9-]+|ORD-\d{4}-\d{5}|INV-[A-Z0-9-]+|LOC-[A-Z0-9-]+|\b[SC]\d{2,3}\b)/g;

export default function AskPanel({ onRef }: { onRef: (ref: string) => void }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => t.busy);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [turns]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setQ('');
    const history = turns.filter((t) => t.answer).map((t) => ({ q: t.q, a: t.answer! }));
    setTurns((ts) => [...ts, { q: text, steps: [], busy: true }]);
    const patch = (f: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? f(t) : t)));
    try {
      const res = await fetch('/api/gi/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: text, history, dataset: 'demo' }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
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
          if (!line) continue;
          const e = JSON.parse(line) as AssistantEvent;
          if (e.t === 'step') patch((t) => ({ ...t, steps: [...t.steps, { tool: e.tool, summary: e.summary }] }));
          else if (e.t === 'answer') patch((t) => ({ ...t, answer: e.text, cited: e.cited, sources: e.sources, unverified: e.unverified, rejected: e.rejected, corrected: e.corrected, busy: false }));
          else if (e.t === 'error') patch((t) => ({ ...t, error: e.message, busy: false }));
        }
      }
      patch((t) => ({ ...t, busy: false }));
    } catch (err) {
      patch((t) => ({ ...t, error: err instanceof Error ? err.message : String(err), busy: false }));
    }
  }

  const linkify = (s: string): ReactNode[] =>
    s.split(REF).map((part, i) => (i % 2 === 1 ? <button key={i} className="ref" onClick={() => onRef(part)}>{part}</button> : <Fragment key={i}>{part}</Fragment>));
  const render = (text: string) => {
    const lines = text.split('\n');
    const out: ReactNode[] = [];
    let list: ReactNode[] = [];
    const flush = () => { if (list.length) { out.push(<ul key={`u${out.length}`}>{list}</ul>); list = []; } };
    lines.forEach((l, i) => {
      const bold = (x: string) => x.split(/\*\*(.+?)\*\*/g).map((p, j) => (j % 2 ? <b key={j}>{linkify(p)}</b> : <Fragment key={j}>{linkify(p)}</Fragment>));
      if (/^\s*([-*•]|\d+\.)\s+/.test(l)) list.push(<li key={i}>{bold(l.replace(/^\s*([-*•]|\d+\.)\s+/, ''))}</li>);
      else { flush(); if (l.trim()) out.push(<p key={i}>{bold(l)}</p>); }
    });
    flush();
    return out;
  };

  return (
    <>
      {!open && (
        <button className="ask-fab" onClick={() => setOpen(true)} aria-label="Kérdezd az agentet">
          <span className="orb" aria-hidden /> Kérdezd az agentet
        </button>
      )}
      {open && (
        <aside className="ask" aria-label="Vezetői asszisztens">
          <header>
            <div>
              <b><span className="orb" aria-hidden /> Vezetői asszisztens</b>
              <small>csak olvas · minden szám kódból · demó adatkészlet</small>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Bezárás">✕</button>
          </header>
          <div className="ask-body" ref={box}>
            {turns.length === 0 && (
              <div className="ask-empty">
                <p>Kérdezz a fuvarokról, partnerekről, fedezetről, az eltérésekről vagy a szerződések feltételeiről. Az agent az adatból válaszol, és minden számot ellenőrzünk, mielőtt eléd kerül.</p>
                <div className="chips">{SUGGEST.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className="turn">
                <div className="q">{t.q}</div>
                {t.steps.length > 0 && (
                  <ol className="steps">
                    {t.steps.map((s, j) => <li key={j} className={s.tool === 'ellenőrzés' ? 'chk' : ''}><span>{TOOL_LABEL[s.tool] ?? s.tool}</span><em>{s.summary}</em></li>)}
                    {t.busy && <li className="run"><span>gondolkodik</span><em>…</em></li>}
                  </ol>
                )}
                {t.busy && !t.steps.length && <ol className="steps"><li className="run"><span>gondolkodik</span><em>…</em></li></ol>}
                {t.answer && (
                  <div className="a">
                    {render(t.answer)}
                    {!!t.sources?.length && (
                      <div className="srcs">
                        <span className="srcs-h">Forrás a dokumentumokból</span>
                        {t.sources.map((s) => (
                          <details key={s.ref}>
                            <summary><code>{s.ref}</code> {s.document} · {s.section_no}. pont ({s.section_title}) · {s.page}. oldal</summary>
                            <blockquote>{s.text}</blockquote>
                          </details>
                        ))}
                      </div>
                    )}
                    <div className={`verify ${t.unverified?.length ? 'warn' : ''}`}>
                      {t.unverified?.length ? `⚠ Nem ellenőrizhető szám: ${t.unverified.join(', ')}` : `✓ Minden szám eszközből${t.corrected ? ' (egy javítási kör után)' : ''}`}
                      {!!t.rejected?.length && <span> · {t.rejected.length} hivatkozás elutasítva</span>}
                    </div>
                  </div>
                )}
                {t.error && <div className="a err">{t.error}</div>}
              </div>
            ))}
          </div>
          <form className="ask-in" onSubmit={(e) => { e.preventDefault(); send(q); }}>
            <textarea value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pl. Melyik alvállalkozónál kell tárgyalni?" rows={2}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(q); } }} />
            <button type="submit" disabled={busy || !q.trim()} aria-label="Küldés">↑</button>
          </form>
        </aside>
      )}
    </>
  );
}
