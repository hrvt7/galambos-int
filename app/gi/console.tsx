'use client';
import { useMemo, useRef, useState } from 'react';
import type { ConsolePayload } from '../../lib/gi/service';

type A = ConsolePayload['anomalies'][number];
type Tab = 'overview' | 'anomalies' | 'import' | 'eval';

const eur = (n: number) => `${Math.round(n).toLocaleString('hu-HU')} €`;
const money = (n: number | null, cur: string | null) =>
  n == null ? '–' : cur === 'HUF' ? `${Math.round(n).toLocaleString('hu-HU')} Ft` : cur === 'EUR' ? `${n.toLocaleString('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : n.toLocaleString('hu-HU');
const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')}%`;
const GROUPS = ['bevétel', 'költség', 'kockázat', 'működés'] as const;
const GROUP_LABEL: Record<string, string> = { bevétel: 'Elmaradt bevétel', költség: 'Túlfizetett költség', kockázat: 'Kockázat', működés: 'Működés' };
const SEV_LABEL: Record<string, string> = { high: 'Magas', medium: 'Közepes', low: 'Alacsony' };
const TABLE_LABEL: Record<string, string> = {
  transport_orders: 'Megbízás', invoice_lines: 'Számlasor', invoices: 'Számla', shipment_events: 'GPS-esemény', documents: 'Dokumentum',
  tariffs: 'Tarifa', warehouse_movements: 'Raktármozgás', cost_items: 'Költségtétel', locations: 'Telephely',
};
const HIDE = new Set(['org_id', 'import_id', 'source', 'extraction_confidence', 'confidence', 'lat', 'lon']);
const STEPS = ['Fájlok beolvasása', 'Oszlopok felismerése', 'Normalizálás, duplikátumszűrés', '12 szabály futtatása'];

export default function Console() {
  const [data, setData] = useState<ConsolePayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [sel, setSel] = useState<A | null>(null);
  const [group, setGroup] = useState<string>('all');
  const [type, setType] = useState<string>('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Record<string, 'task' | 'dismissed'>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const keyOf = (a: A) => `${a.type}|${a.ref_id}`;

  async function run(mode: 'demo-files' | 'generator' | 'upload') {
    setBusy(true); setErr(null); setSel(null);
    const fd = new FormData();
    fd.set('mode', mode);
    if (mode === 'upload') for (const f of Array.from(fileRef.current?.files ?? [])) fd.append('files', f);
    try {
      const res = await fetch('/api/gi/run', { method: 'POST', body: fd });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      setData(j); setTab('overview'); setStatus({});
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const list = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.anomalies.filter((a) => (group === 'all' || a.group === group) && (type === 'all' || a.type === type) && (!needle || `${a.title} ${a.counterparty} ${a.ref_id}`.toLowerCase().includes(needle)));
  }, [data, group, type, q]);

  const open = (a: A) => { setSel(a); setTab('anomalies'); };

  return (
    <div className="gi">
      <header className="gi-top">
        <div className="gi-brand">
          <span className="gi-mark">GI</span>
          <div>
            <div className="gi-name">Galambos Intelligence</div>
            <div className="gi-sub">{data ? data.org : 'Fuvar · számla · telematika · raktár egy helyen'}</div>
          </div>
        </div>
        {data && (
          <div className="gi-meta">
            <span>Időszak: {data.period.from} – {data.period.to}</span>
            <span>Elemzés napja: {data.asOf}</span>
            <span className="gi-pill">szintetikus demóadat</span>
          </div>
        )}
      </header>

      {!data && (
        <section className="gi-start">
          <h1>Hol folyik el a pénz a rendszereid között?</h1>
          <p>A megbízás a fuvarszervezőben van, a várakozás a telematikában, a számla a számlázóban, a CMR az archívumban. A rendszer összeveti őket, és tételesen, euróban, bizonyítékkal megmutatja, ami elveszik.</p>
          <div className="gi-sources">
            <button className="gi-src primary" disabled={busy} onClick={() => run('demo-files')}>
              <b>Demó exportok betöltése</b>
              <span>4 fájl, ahogy a rendszerek kiadják: pontosvesszős CSV magyar fejléccel, német telematika helyi idővel, tabulált archívum, Excel-számlák. Benne hibás és duplikált sorok.</span>
            </button>
            <label className={`gi-src ${busy ? 'off' : ''}`}>
              <b>Saját exportok feltöltése</b>
              <span>CSV vagy XLSX, legfeljebb 8 fájl. Az oszlopokat a rendszer ismeri fel; amit nem, arra javaslatot ad.</span>
              <input ref={fileRef} type="file" multiple accept=".csv,.txt,.xlsx" disabled={busy} onChange={() => fileRef.current?.files?.length && run('upload')} />
            </label>
          </div>
          {busy && (
            <ol className="gi-steps">
              {STEPS.map((s) => <li key={s}><i />{s}</li>)}
            </ol>
          )}
          {err && <p className="gi-err">{err}</p>}
        </section>
      )}

      {data && (
        <>
          <nav className="gi-tabs">
            {([['overview', 'Áttekintés'], ['anomalies', `Eltérések · ${data.totals.anomalies}`], ['import', 'Adatbetöltés'], ['eval', 'Mérés']] as [Tab, string][]).map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
            ))}
            <span className="gi-spacer" />
            <button className="gi-ghost" disabled={busy} onClick={() => setData(null)}>Új elemzés</button>
          </nav>

          {tab === 'overview' && (
            <section className="gi-overview">
              <div className="gi-kpis">
                <div className="kpi money"><div className="k">Visszanyerhető pénz</div><div className="v">{eur(data.totals.recoverableEur)}</div><div className="s">ki nem számlázott bevétel + túlfizetett költség</div></div>
                <div className="kpi"><div className="k">Kockázatban</div><div className="v">{eur(data.totals.exposureEur - data.totals.recoverableEur)}</div><div className="s">hiányzó POD, göngyöleg, költségnövekedés – becsült</div></div>
                <div className="kpi"><div className="k">Magas prioritású tétel</div><div className="v">{data.totals.high}</div><div className="s">{data.totals.anomalies} eltérésből</div></div>
                <div className="kpi"><div className="k">Feldolgozott sor</div><div className="v">{data.totals.rows.toLocaleString('hu-HU')}</div><div className="s">{data.source === 'import' ? `beolvasás ${(data.timing.importMs / 1000).toFixed(1).replace('.', ',')} mp · ` : ''}elemzés {data.timing.rulesMs} ms</div></div>
              </div>

              <div className="gi-two">
                <div className="gi-card">
                  <h2>Hol folyik el a pénz</h2>
                  <div className="gi-legend">{GROUPS.map((g) => <span key={g} className={`g-${g}`}><i />{GROUP_LABEL[g]}</span>)}</div>
                  <ul className="gi-bars">
                    {data.byType.map((b) => (
                      <li key={b.type}>
                        <button onClick={() => { setType(b.type); setGroup('all'); setTab('anomalies'); }}>
                          <span className="l">{b.label}<em>{b.count} db</em></span>
                          <span className="bar"><span className={`g-${b.group}`} style={{ width: `${Math.max(1.5, (b.exposureEur / data.byType[0].exposureEur) * 100)}%` }} /></span>
                          <span className="n">{b.exposureEur ? eur(b.exposureEur) : 'nem pénzbeli'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="gi-card">
                  <h2>Mintázatok</h2>
                  {data.insights.length === 0 && <p className="muted">Nincs ismétlődő minta.</p>}
                  {data.insights.map((i) => (
                    <div key={i.title} className="gi-insight"><b>{i.title}</b><p>{i.detail}</p></div>
                  ))}
                  <h2 style={{ marginTop: 22 }}>Első öt teendő</h2>
                  <ol className="gi-top5">
                    {data.anomalies.filter((a) => (a.group === 'bevétel' || a.group === 'költség') && a.type !== 'cost_increase').slice(0, 5).map((a) => (
                      <li key={keyOf(a)}><button onClick={() => open(a)}><span>{a.title}</span><b>{eur(a.exposure_eur)}</b></button></li>
                    ))}
                  </ol>
                </div>
              </div>
            </section>
          )}

          {tab === 'anomalies' && (
            <section className="gi-split">
              <div className="gi-listwrap">
                <div className="gi-filters">
                  <div className="chips">
                    {['all', ...GROUPS].map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => { setGroup(g); setType('all'); }}>{g === 'all' ? 'Mind' : GROUP_LABEL[g]}</button>)}
                  </div>
                  <div className="row">
                    <select value={type} onChange={(e) => setType(e.target.value)}>
                      <option value="all">Minden típus</option>
                      {data.byType.map((b) => <option key={b.type} value={b.type}>{b.label} ({b.count})</option>)}
                    </select>
                    <input placeholder="Keresés: fuvarszám, partner…" value={q} onChange={(e) => setQ(e.target.value)} />
                  </div>
                </div>
                <div className="gi-table">
                  <table>
                    <thead><tr><th>Prioritás</th><th>Eltérés</th><th>Partner</th><th className="r">Kitettség</th></tr></thead>
                    <tbody>
                      {list.map((a) => (
                        <tr key={keyOf(a)} className={`${sel && keyOf(sel) === keyOf(a) ? 'on' : ''} ${status[keyOf(a)] ?? ''}`} onClick={() => { setSel(a); if (window.innerWidth < 1050) setTimeout(() => document.querySelector('.gi-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); }}>
                          <td><span className={`sev ${a.severity}`}>{SEV_LABEL[a.severity]}</span></td>
                          <td><div className="t">{a.title}</div><div className="sub">{a.label}</div></td>
                          <td className="sub">{a.counterparty}</td>
                          <td className="r mono">{a.exposure_eur ? eur(a.exposure_eur) : '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {list.length === 0 && <p className="muted pad">Nincs a szűrésnek megfelelő tétel.</p>}
                </div>
              </div>
              <aside className="gi-detail">
                {!sel && <p className="muted">Válassz egy tételt: itt látod, miből számolta a rendszer, és mi a teendő.</p>}
                {sel && <Detail a={sel} rows={data.evidenceRows} status={status[keyOf(sel)]} onStatus={(s) => setStatus({ ...status, [keyOf(sel)]: s })} />}
              </aside>
            </section>
          )}

          {tab === 'import' && (
            <section className="gi-import">
              {data.source === 'generator' && <p className="muted">Ez a futás közvetlenül a szintetikus adatbázison ment, fájlbetöltés nélkül.</p>}
              {data.files.map((f) => (
                <div key={f.file} className="gi-card">
                  <div className="gi-filehead">
                    <div><b className="mono">{f.file}</b><span className="muted"> → {f.entityLabel}</span></div>
                    <span className="muted mono">{f.ms} ms</span>
                  </div>
                  <div className="gi-stat">
                    <span><b>{f.stats.rows.toLocaleString('hu-HU')}</b> sor</span>
                    <span className="ok"><b>{f.stats.ok.toLocaleString('hu-HU')}</b> betöltve</span>
                    <span className="bad"><b>{f.stats.errors}</b> hibás sor visszautasítva</span>
                    <span className="dup"><b>{f.stats.duplicates}</b> duplikált sor kiszűrve</span>
                  </div>
                  {f.missingRequired.length > 0 && <p className="gi-err">Hiányzó kötelező oszlop: {f.missingRequired.join(', ')}</p>}
                  <div className="gi-map">
                    {f.mapping.map((m) => (
                      <div key={m.header} className={m.field ? '' : 'skip'}>
                        <span>{m.header}</span><i>→</i><span className="mono">{m.field ?? 'kihagyva'}</span>
                        {m.field && <em className={`src ${m.source}`}>{{ dictionary: 'szótár', saved: 'mentett', ai: 'AI-javaslat', manual: 'kézi', none: '' }[m.source]}</em>}
                      </div>
                    ))}
                  </div>
                  {f.errors.length > 0 && (
                    <details>
                      <summary>Visszautasított sorok (első {f.errors.length})</summary>
                      <ul className="gi-errs">{f.errors.map((e, i) => <li key={i}><span className="mono">{e.row}. sor</span> {e.message}</li>)}</ul>
                    </details>
                  )}
                </div>
              ))}
            </section>
          )}

          {tab === 'eval' && (
            <section className="gi-card">
              <h2>Mérés a beültetett hibákon</h2>
              {!data.evaluation && <p className="muted">Saját feltöltött adatnál nincs előre ismert helyes válasz, ezért itt nincs mérés.</p>}
              {data.evaluation && (
                <>
                  <p className="muted">A szintetikus adatba előre ismert helyekre {data.evaluation.total.expected} hibát rejtettünk, mellé jogos, de gyanúsan hasonló eseteket (tolerancián belüli kerekítés, engedélyezett pótdíj, határidőn belül késő POD, helyesen kiszámlázott várakozás). Ez a gépezet helyességét méri, nem éles adaton elért eredmény.</p>
                  <div className="gi-kpis small">
                    <div className="kpi"><div className="k">Megtalálva</div><div className="v">{data.evaluation.total.truePositives} / {data.evaluation.total.expected}</div></div>
                    <div className="kpi"><div className="k">Téves riasztás</div><div className="v">{data.evaluation.total.found - data.evaluation.total.truePositives}</div></div>
                    <div className="kpi"><div className="k">Precision</div><div className="v">{pct(data.evaluation.total.precision)}</div></div>
                    <div className="kpi"><div className="k">Recall</div><div className="v">{pct(data.evaluation.total.recall)}</div></div>
                  </div>
                  <table className="gi-evt">
                    <thead><tr><th>Típus</th><th className="r">Elrejtve</th><th className="r">Jelezve</th><th className="r">Helyes</th><th className="r">Precision</th><th className="r">Recall</th></tr></thead>
                    <tbody>
                      {data.evaluation.byType.map((s) => (
                        <tr key={s.type}><td>{data.byType.find((b) => b.type === s.type)?.label ?? s.type}</td><td className="r mono">{s.expected}</td><td className="r mono">{s.found}</td><td className="r mono">{s.truePositives}</td><td className="r mono">{pct(s.precision)}</td><td className="r mono">{pct(s.recall)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Detail({ a, rows, status, onStatus }: { a: A; rows: ConsolePayload['evidenceRows']; status?: 'task' | 'dismissed'; onStatus: (s: 'task' | 'dismissed') => void }) {
  return (
    <div className="gi-det">
      <div className="head">
        <span className={`sev ${a.severity}`}>{SEV_LABEL[a.severity]}</span>
        <span className="muted">{a.label}</span>
      </div>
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
        <div><span>Kitettség</span><b>{a.exposure_eur ? eur(a.exposure_eur) : '–'}</b></div>
        <div><span>Bizonyosság</span><b>{Math.round(a.confidence * 100)}%</b></div>
      </div>
      <div className="act"><span>Javasolt lépés</span><p>{a.recommended_action}</p></div>
      <h4>Bizonyíték · {a.evidence.length} forrássor</h4>
      <ul className="ev">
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
      </ul>
      <div className="btns">
        <button className={status === 'task' ? 'on' : ''} onClick={() => onStatus('task')}>{status === 'task' ? 'Feladatként kiadva' : 'Feladatként kiadom'}</button>
        <button className={`ghost ${status === 'dismissed' ? 'on' : ''}`} onClick={() => onStatus('dismissed')}>{status === 'dismissed' ? 'Elvetve' : 'Elvetem'}</button>
      </div>
    </div>
  );
}
