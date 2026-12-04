'use client';
// Upload step 2: the user checks the proposed column mapping before anything is imported. Dictionary matches,
// AI proposals and unmatched columns are shown apart; AI proposals are highlighted and counted on the button,
// so nothing the model suggested takes effect without a click.
import { useMemo, useState } from 'react';
import type { ConfirmedSource, SourceProposal } from '../../lib/gi/service';

const FROM: Record<SourceProposal['columns'][number]['from'], string> = { dictionary: 'szótár', ai: 'AI-javaslat', saved: 'mentett', none: '—' };

function initial(p: SourceProposal): ConfirmedSource {
  return { entity: p.entity, mapping: Object.fromEntries(p.columns.map((c) => [c.header, c.field])), values: Object.fromEntries(p.aiValues.map((v) => [v.field, { ...v.values }])) };
}

/** Problems that block one source: a field chosen twice, or a required field left without a column. */
function problems(p: SourceProposal, c: ConfirmedSource): string[] {
  const used = Object.values(c.mapping).filter((x): x is string => !!x);
  const label = (f: string) => p.fields.find((x) => x.name === f)?.label ?? f;
  return [
    ...[...new Set(used.filter((f, i) => used.indexOf(f) !== i))].map((f) => `${label(f)}: több oszlophoz is hozzárendelve`),
    ...p.fields.filter((f) => f.required && !used.includes(f.name)).map((f) => `${f.label}: kötelező, válassz hozzá oszlopot`),
  ];
}

export default function MappingReview({ sources, ai, busy, onConfirm, onCancel, onEntity }: {
  sources: SourceProposal[];
  ai: boolean;
  busy: boolean;
  onConfirm: (c: Record<string, ConfirmedSource>) => void;
  onCancel: () => void;
  onEntity: (source: string, entity: string) => void;
}) {
  const [conf, setConf] = useState<Record<string, ConfirmedSource>>(() => Object.fromEntries(sources.map((p) => [p.source, initial(p)])));
  // a new proposal (e.g. after changing the data type of a source) resets that source
  const key = sources.map((p) => `${p.source}:${p.entity}`).join('|');
  const [seen, setSeen] = useState(key);
  if (seen !== key) { setSeen(key); setConf(Object.fromEntries(sources.map((p) => [p.source, initial(p)]))); }

  const issues = useMemo(() => Object.fromEntries(sources.map((p) => [p.source, conf[p.source] ? problems(p, conf[p.source]) : []])), [sources, conf]);
  const blocked = Object.values(issues).some((x) => x.length);
  const aiCount = sources.reduce((n, p) => {
    const c = conf[p.source];
    if (!c) return n;
    const cols = p.columns.filter((col) => col.from === 'ai' && c.mapping[col.header] === col.field).length;
    const vals = Object.values(c.values ?? {}).reduce((s, m) => s + Object.keys(m).length, 0);
    return n + cols + vals;
  }, 0);

  const setField = (source: string, header: string, field: string | null) => setConf((s) => ({ ...s, [source]: { ...s[source], mapping: { ...s[source].mapping, [header]: field } } }));
  const dropValue = (source: string, field: string, value: string) => setConf((s) => {
    const values = { ...(s[source].values ?? {}) };
    const m = { ...(values[field] ?? {}) };
    delete m[value];
    values[field] = m;
    return { ...s, [source]: { ...s[source], values } };
  });

  return (
    <section className="gx-review" aria-label="Oszlophozzárendelés jóváhagyása">
      <div className="gx-review-head">
        <div>
          <p className="eyebrow">2 / 3 · Ellenőrzés</p>
          <h2>Nézd át, melyik oszlop mit jelent</h2>
          <p className="lede">Semmi nem töltődik be, amíg jóvá nem hagyod. A szótárból felismert oszlopok mellett {ai ? 'az AI javaslatai külön jelölve látszanak' : 'az AI most nem futott (nincs kulcs)'}; bármelyiket átírhatod, vagy kihagyhatod.</p>
        </div>
      </div>

      {sources.map((p) => {
        const c = conf[p.source];
        if (!c) return null;
        const own = issues[p.source] ?? [];
        return (
          <div key={p.source} className="gx-panel gx-src">
            <div className="gx-src-head">
              <h3>{p.source}</h3>
              <span className="muted">{p.rows.toLocaleString('hu-HU')} sor</span>
              <label className="gx-entity">
                Adattípus
                <select value={p.entity} disabled={busy} onChange={(e) => onEntity(p.source, e.target.value)}>
                  {p.entities.map((e) => <option key={e.entity} value={e.entity}>{e.label}</option>)}
                </select>
              </label>
            </div>
            <table className="gx-maptable">
              <thead><tr><th>Oszlop a fájlban</th><th>Minta</th><th>Jelentése</th><th>Forrás</th></tr></thead>
              <tbody>
                {p.columns.map((col) => {
                  const chosen = c.mapping[col.header] ?? null;
                  const changed = chosen !== col.field;
                  const isAi = col.from === 'ai' && !changed;
                  return (
                    <tr key={col.header} className={isAi ? 'ai' : !chosen ? 'skip' : ''}>
                      <td><code>{col.header || '(üres fejléc)'}</code></td>
                      <td className="muted">{col.samples.join(' · ') || '—'}</td>
                      <td>
                        <select aria-label={`${col.header} jelentése`} value={chosen ?? ''} onChange={(e) => setField(p.source, col.header, e.target.value || null)}>
                          <option value="">— kihagyom —</option>
                          {p.fields.map((f) => <option key={f.name} value={f.name}>{f.label}{f.required ? ' *' : ''}</option>)}
                        </select>
                      </td>
                      <td><span className={`gx-from ${isAi ? 'ai' : changed ? 'you' : col.from}`}>{changed ? 'te állítottad' : FROM[col.from]}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {p.aiValues.some((v) => Object.keys(c.values?.[v.field] ?? {}).length) && (
              <div className="gx-values">
                <p><b>Kódolt értékek, AI-fordítással</b> · ami nem jó, vedd ki; a kivett értékű sorok hibásként kimaradnak.</p>
                {p.aiValues.map((v) => Object.entries(c.values?.[v.field] ?? {}).map(([from, to]) => (
                  <span key={`${v.field}:${from}`} className="gx-val">
                    <code>{from}</code> → {to}
                    <button type="button" aria-label={`${from} fordítás elvetése`} onClick={() => dropValue(p.source, v.field, from)}>×</button>
                  </span>
                )))}
              </div>
            )}
            {own.length > 0 && <ul className="gx-problems">{own.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        );
      })}

      <div className="gx-review-actions">
        <button className="gx-btn ghost" type="button" disabled={busy} onClick={onCancel}>Mégse</button>
        <button className="gx-btn primary" type="button" disabled={busy || blocked} onClick={() => onConfirm(conf)}>
          {blocked ? 'Előbb javítsd a jelölt hibákat' : aiCount ? `Jóváhagyom és elemzem (${aiCount} AI-javaslattal)` : 'Jóváhagyom és elemzem'}
        </button>
      </div>
    </section>
  );
}
