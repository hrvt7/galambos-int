'use client';

import { Fragment, useMemo, useRef, useState } from 'react';
import type { RunEvent } from '../lib/pipeline';
import type { AgentStep } from '../lib/agent/investigate';
import type { DiscrepancyClass, Finding, ReconciliationResult } from '../lib/types';

const CLASS_LABEL: Record<DiscrepancyClass, string> = {
  cutoff_timing: 'Vágási idő',
  missing_delivery_note: 'Hiányzó bizonylat',
  duplicate_line: 'Duplikált sor',
  type_code_mismatch: 'Típuscsere',
  qty_mismatch: 'Darabszám-eltérés',
  scrap_unbooked: 'Le nem vezetett selejt',
  wash_reject_pending: 'Mosási selejt, jegyzőkönyv előtt',
  unknown_document: 'Ismeretlen bizonylat',
  unexplained: 'Megmagyarázatlan',
};
const ROOT_LABEL: Record<string, string> = {
  stocktake_correction: 'Leltárkorrekció, amiről az ügyfél nem tud',
  unrecorded_movement: 'Rögzítetlen mozgás',
  customer_booking_error: 'Ügyféloldali könyvelési hiba',
  physical_loss: 'Fizikai veszteség',
  undetermined: 'Nem megállapítható',
};
const STAGES = [
  { key: 'load', title: 'Adatok betöltése' },
  { key: 'extract', title: 'Kimutatás beolvasása (AI)' },
  { key: 'reconcile', title: 'Egyeztetés (kód)' },
  { key: 'agent', title: 'Nyomozás (AI-agent)' },
  { key: 'save', title: 'Mentés' },
] as const;

const eur = (s: string | number) =>
  `${Number(s).toLocaleString('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

type StageState = { status: 'idle' | 'start' | 'done'; detail?: string; ms?: number };
type AgentDone = Extract<RunEvent, { type: 'agent_done' }>['investigation'];

export default function Workbench({ customerName, fake, model }: { customerName: string; fake: boolean; model: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<Record<string, StageState>>({});
  const [extraction, setExtraction] = useState<Extract<RunEvent, { type: 'extraction' }> | null>(null);
  const [rec, setRec] = useState<{ result: ReconciliationResult; totals: { grossEur: string; explainedEur: string; unexplainedEur: string } } | null>(null);
  const [agentSteps, setAgentSteps] = useState<Record<number, AgentStep[]>>({});
  const [agentDone, setAgentDone] = useState<Record<number, AgentDone>>({});
  const [evalRes, setEvalRes] = useState<Extract<RunEvent, { type: 'eval' }> | null>(null);
  const [done, setDone] = useState<Extract<RunEvent, { type: 'done' }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setStages({}); setExtraction(null); setRec(null); setAgentSteps({}); setAgentDone({}); setEvalRes(null); setDone(null); setError(null); setOpenRow(null);
  }

  async function run(useSample: boolean) {
    reset();
    setRunning(true);
    const fd = new FormData();
    if (!useSample && file) fd.append('file', file);
    try {
      const res = await fetch('/api/runs', { method: 'POST', body: fd });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(j.error ?? 'Ismeretlen hiba');
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) if (line.trim()) handle(JSON.parse(line) as RunEvent);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  function handle(e: RunEvent) {
    switch (e.type) {
      case 'stage':
        setStages((s) => ({ ...s, [e.stage]: { status: e.status, detail: e.detail ?? s[e.stage]?.detail, ms: e.ms } }));
        break;
      case 'extraction': setExtraction(e); break;
      case 'reconciliation': setRec({ result: e.result, totals: e.totals }); break;
      case 'agent_step': setAgentSteps((s) => ({ ...s, [e.findingIndex]: [...(s[e.findingIndex] ?? []), e.step] })); break;
      case 'agent_done': setAgentDone((s) => ({ ...s, [e.findingIndex]: e.investigation })); setOpenRow(e.findingIndex); break;
      case 'eval': setEvalRes(e); break;
      case 'done': setDone(e); break;
      case 'error': setError(e.message); break;
    }
  }

  const findings = rec?.result.findings ?? [];
  const sorted = useMemo(
    () => findings.map((f, i) => ({ f, i })).sort((a, b) => Number(b.f.class === 'unexplained') - Number(a.f.class === 'unexplained') || Math.abs(Number(b.f.amountEur)) - Math.abs(Number(a.f.amountEur))),
    [findings],
  );
  const agentIndexes = Object.keys(agentSteps).map(Number);

  return (
    <div className="shell">
      <header className="topbar">
        <h1>GöngyölegKontroll</h1>
        <span className="meta">
          {customerName} · Galambos Logistic (demó) · modell: <span className="mono">{fake ? 'SZIMULÁLT' : model}</span>
        </span>
      </header>

      {fake && <div className="warn">Szimulált modell fut (DEMO_FAKE_AI). Ez csak a felület helyi ellenőrzésére szolgál; éles bemutatón a valódi Claude API fut.</div>}

      <div className="grid">
        <aside>
          <div className="panel">
            <p className="label">Ügyfélkimutatás</p>
            <div className={`drop ${file ? 'has' : ''}`} onClick={() => inputRef.current?.click()} style={{ cursor: 'pointer' }}>
              {file ? file.name : 'XLSX kiválasztása'}
              <input ref={inputRef} type="file" accept=".xlsx" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn" disabled={running || !file} onClick={() => run(false)}>Egyeztetés indítása</button>
              <button className="btn ghost" disabled={running} onClick={() => run(true)}>Mintával</button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>
              Nincs fájlod? <a href="/api/sample">Töltsd le a novemberi mintakimutatást</a>, és töltsd fel.
            </p>
          </div>

          <div className="panel" style={{ marginTop: 16 }}>
            <p className="label">Folyamat</p>
            <ol className="stages">
              {STAGES.map(({ key, title }) => {
                const s = stages[key] ?? { status: 'idle' };
                return (
                  <li key={key}>
                    <span className={`dot ${s.status === 'start' ? 'run' : s.status === 'done' ? 'ok' : ''}`} />
                    <div>
                      <div className="t">{title}</div>
                      {s.detail && <div className="d">{s.detail}</div>}
                    </div>
                    <span className="ms mono">{s.ms !== undefined ? `${(s.ms / 1000).toFixed(1)} s` : ''}</span>
                  </li>
                );
              })}
            </ol>
            {done && (
              <p className="muted mono" style={{ fontSize: 12, marginBottom: 0 }}>
                Összesen {(done.durationMs / 1000).toFixed(1)} s · {done.tokens.input.toLocaleString('hu-HU')} + {done.tokens.output.toLocaleString('hu-HU')} token{done.runId ? ` · futás #${done.runId}` : ''}
              </p>
            )}
          </div>
        </aside>

        <main>
          {error && <div className="warn">Hiba: {error}</div>}
          {!rec && !error && (
            <div className="panel muted">
              <p style={{ marginTop: 0 }}>
                Az ügyfél havi göngyölegkimutatását a rendszer összeveti a raktári mozgásokkal és a mosósori adatokkal.
                Minden eltérést euróban mutat, okkal és bizonyítékkal.
              </p>
              <p style={{ marginBottom: 0 }}>Az összegeket kód számolja. Az AI csak beolvas, nyomoz és fogalmaz.</p>
            </div>
          )}

          {extraction && extraction.issues.length > 0 && (
            <div className="warn">
              A beolvasás {extraction.issues.length} pontja ellenőrizendő: {extraction.issues.slice(0, 3).join(' · ')}
            </div>
          )}

          {rec && (
            <>
              <div className="headline">
                <div><div className="k">Bruttó eltérés</div><div className="v">{eur(rec.totals.grossEur)}</div></div>
                <div><div className="k">Szabállyal megmagyarázva</div><div className="v">{eur(rec.totals.explainedEur)}</div></div>
                <div className="signal"><div className="k">Nyomozásra vár</div><div className="v">{eur(rec.totals.unexplainedEur)}</div></div>
              </div>

              <div className="section"><h2>Egyenleg típusonként</h2><span className="muted">{rec.result.periodFrom} – {rec.result.periodTo}</span></div>
              <div className="panel table">
                <table>
                  <thead>
                    <tr><th>Típus</th><th className="num">Nálunk</th><th className="num">Ügyfélnél</th><th className="num">Eltérés</th><th className="num">Eltérés €</th><th>Megmagyarázva / maradék</th></tr>
                  </thead>
                  <tbody>
                    {rec.result.balances.map((b) => {
                      const total = Math.abs(b.explained) + Math.abs(b.residual) || 1;
                      return (
                        <tr key={b.typeCode}>
                          <td className="mono">{b.typeCode}</td>
                          <td className="num">{b.ourClosing}</td>
                          <td className="num">{b.customerClosing}</td>
                          <td className="num">{signed(b.diff)}</td>
                          <td className="num">{eur(b.diffEur)}</td>
                          <td>
                            <div className="bridge" title={`megmagyarázva ${b.explained} db, maradék ${b.residual} db`}>
                              <span className="ex" style={{ width: `${(Math.abs(b.explained) / total) * 100}%` }} />
                              <span className="res" style={{ left: `${(Math.abs(b.explained) / total) * 100}%`, width: `${(Math.abs(b.residual) / total) * 100}%` }} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {agentIndexes.map((i) => (
                <AgentPanel key={i} finding={findings[i]} steps={agentSteps[i]} done={agentDone[i]} />
              ))}

              <div className="section"><h2>Eltérések ({findings.length})</h2><span className="muted">Kattints egy sorra a bizonyítékért</span></div>
              <div className="panel table">
                <table>
                  <thead>
                    <tr><th>Ok</th><th>Típus</th><th>Bizonylat</th><th className="num">db</th><th className="num">€</th></tr>
                  </thead>
                  <tbody>
                    {sorted.map(({ f, i }) => (
                      <Fragment key={i}>
                        <tr className={`click ${f.class === 'unexplained' ? 'open-row' : ''}`} onClick={() => setOpenRow(openRow === i ? null : i)}>
                          <td><span className={`tag ${f.class === 'unexplained' ? 'signal' : ''}`}>{CLASS_LABEL[f.class]}</span></td>
                          <td className="mono">{f.typeCode}{f.counterpartTypeCode ? ` ↔ ${f.counterpartTypeCode}` : ''}</td>
                          <td className="mono">{f.docNo ?? '—'}</td>
                          <td className="num">{signed(f.qty)}</td>
                          <td className="num">{eur(f.amountEur)}</td>
                        </tr>
                        {openRow === i && (
                          <tr>
                            <td colSpan={5}>
                              <div className="detail">
                                <div>{agentDone[i]?.conclusion?.explanation ?? f.note}</div>
                                <div className="mono muted" style={{ fontSize: 12, marginTop: 6 }}>
                                  Bizonyíték: {(agentDone[i]?.conclusion?.evidenceIds ?? f.evidence).join(', ') || '—'}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {evalRes && (
            <>
              <div className="section"><h2>Mérés a beinjektált hibákhoz képest</h2><span className="muted">csak a demóban van ground truth</span></div>
              <div className="panel eval">
                <div><div className="label">Precision</div><div className="v">{(evalRes.precision * 100).toFixed(1)} %</div></div>
                <div><div className="label">Recall</div><div className="v">{(evalRes.recall * 100).toFixed(1)} %</div></div>
                <div><div className="label">Megtalált hiba</div><div className="v">{evalRes.truePositives} / {evalRes.injected}</div></div>
                <div><div className="label">Téves riasztás</div><div className="v">{evalRes.falsePositives.length}</div></div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function AgentPanel({ finding, steps, done }: { finding: Finding; steps: AgentStep[]; done?: AgentDone }) {
  const c = done?.conclusion;
  return (
    <div className="agent">
      <p className="label" style={{ color: 'var(--signal)' }}>Nyomozó agent · {finding.typeCode} {signed(finding.qty)} db · {eur(finding.amountEur)}</p>
      <ol className="steps">
        {steps.filter((s) => s.tool !== 'submit_conclusion').map((s) => (
          <li key={s.seq}>
            <span className="tool">{s.tool}</span> <span className="arg">{JSON.stringify(s.input)}</span>
            <div className="muted">→ {s.outputSummary}</div>
          </li>
        ))}
        {!done && <li className="muted">dolgozik…</li>}
      </ol>
      {c && (
        <div className="verdict">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="tag signal">{ROOT_LABEL[c.rootCause] ?? c.rootCause}</span>
            <span className="muted mono" style={{ fontSize: 12 }}>bizonyosság {Math.round(c.confidence * 100)} %</span>
            {done?.correct === true && <span className="tag ok">egyezik a ground truth-tal</span>}
          </div>
          <p style={{ margin: '8px 0' }}>{c.explanation}</p>
          <div className="mono muted" style={{ fontSize: 12 }}>Bizonyíték: {c.evidenceIds.join(', ')}</div>
          {done.rejectedEvidence.length > 0 && <div className="mono" style={{ fontSize: 12, color: 'var(--signal)' }}>Elutasított hivatkozás: {done.rejectedEvidence.join(', ')}</div>}
          <p style={{ marginBottom: 0 }}><strong>Javasolt lépés:</strong> {c.suggestedAction}</p>
        </div>
      )}
      {done && !c && <p className="muted">Az agent nem jutott következtetésre ({done.stoppedBecause}).</p>}
    </div>
  );
}
