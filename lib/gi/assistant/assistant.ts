// Management assistant: answers a manager's question from the data with read-only tools.
// Two guards run on the answer before anyone sees it:
//  1) citations: every cited key/id must have been returned by a tool in this conversation;
//  2) numbers: every number in the answer must match a number a tool returned (the model may not compute in its head).
// One correction round is allowed; whatever still fails is reported to the user as "not verified".
import type Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODEL, type MessagesClient } from '../../ai/extract';
import { runTool, toolDefinitions, type Ctx } from './tools';

export const MAX_STEPS = 8;

export type AssistantEvent =
  | { t: 'step'; tool: string; input: unknown; summary: string }
  | { t: 'answer'; text: string; cited: string[]; rejected: string[]; unverified: string[]; corrected: boolean }
  | { t: 'error'; message: string };

/** Optional observability hooks (see lib/gi/observability). The assistant itself stays free of any tracing library. */
export interface AskTrace {
  llm: (info: { turn: number; model: string; lastMessage: unknown }, call: () => Promise<Pick<Anthropic.Message, 'content' | 'usage'>>) => Promise<Pick<Anthropic.Message, 'content' | 'usage'>>;
  tool: (name: string, input: unknown, run: () => unknown) => unknown;
  guard: (info: { unverified: string[]; rejected: string[]; sentBack: boolean }) => void;
}

const SUBMIT: Anthropic.Tool = {
  name: 'submit_answer',
  description: 'A végső válasz a vezetőnek, a felhasznált hivatkozásokkal.',
  input_schema: {
    type: 'object',
    properties: {
      answer: { type: 'string', description: 'Magyarul, tömören: 2–6 mondat vagy rövid felsorolás. Csak eszközből kapott számokat írj le.' },
      cited: { type: 'array', items: { type: 'string' }, description: 'A válaszban használt eltérés-kulcsok (pl. duplicate_invoice:INV-01315), fuvar- vagy partnerazonosítók – csak eszközből kapottak.' },
    },
    required: ['answer', 'cited'],
  },
};

const SYSTEM = `Egy fuvarozó cég vezetői asszisztense vagy a Galambos Intelligence rendszerben. A cég szintetikus demóadat (Nordvia Logisztika Kft.).
A kérdésekre a kapott, csak olvasó eszközökkel válaszolsz. Szabályok:
- Minden számot eszközből vegyél át, pontosan úgy, ahogy kaptad (kerekítheted egész euróra). Fejben ne adj össze, ne számolj arányt vagy különbséget: ha ilyen kell, keresd meg az eszközt, amelyik megadja; ha nincs ilyen, mondd ki, hogy ezt nem tudod megmondani.
- A fedezet itt mindig tervezett fedezet (szerződött árakból, a tényleges számlák nélkül): így nevezd meg, ne „nyereségnek” vagy „tényleges fedezetnek”.
- A saját, kétszer kiállított vevői számla nem visszanyerhető pénz, hanem a vevőnek jóváírandó összeg (credit_note_needed_eur): külön említsd.
- Ha egy eszköz kimaradt vagy nem ellenőrizhető sorokat jelez (unchecked_rows, excluded_no_fx_rate), ezt mondd el a válaszban.
- Ne találj ki adatot, partnert, okot. Ha az adatból nem derül ki valami, mondd meg.
- Legfeljebb ${MAX_STEPS} eszközhívás. Utána kötelezően a submit_answer eszközzel válaszolj.
- A válasz vezetőnek szól: előbb a lényeg (szám + mit jelent), aztán a teendő. Rövid, magyar, szakzsargon nélkül. Az azonosítókat (pl. S07, ORD-2026-00728) írd ki, hogy kattinthatók legyenek.`;

// ---------- number guard ----------
/** Numbers a reader would check: money, counts, percentages. Years, dates and tiny counts are skipped. */
export function numbersInText(text: string): { raw: string; value: number }[] {
  const out: { raw: string; value: number }[] = [];
  const cleaned = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(ORD|INV|IL|EV|DOC|WM|CI|NV|LOC|TAR)-[\w-]+/gi, ' ').replace(/\b[CS]\d{2,3}\b/g, ' ').replace(/\b202[4-8]\b(?![ \u00a0]?(?:€|Ft|EUR|HUF|db))/g, ' ');
  const re = /\d{1,3}(?:[   .]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g;
  for (const m of cleaned.matchAll(re)) {
    const raw = m[0];
    const value = Number(raw.replace(/[   ]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
    if (!Number.isFinite(value)) continue;
    if (!/[.,]/.test(raw) && value <= 12) continue; // "3 teendő", "2 számla"
    out.push({ raw, value });
  }
  return out;
}
export function collectNumbers(x: unknown, acc: number[] = []): number[] {
  if (typeof x === 'number') acc.push(x);
  else if (typeof x === 'string') { const m = x.match(/-?\d+(?:\.\d+)?/g); if (m) for (const s of m) acc.push(Number(s)); }
  else if (Array.isArray(x)) for (const y of x) collectNumbers(y, acc);
  else if (x && typeof x === 'object') for (const y of Object.values(x)) collectNumbers(y, acc);
  return acc;
}
export function unverifiedNumbers(text: string, known: number[]): string[] {
  const ok = (v: number) => known.some((k) => Math.abs(k - v) <= Math.max(0.51, Math.abs(k) * 0.005) || Math.abs(Math.abs(k) - v) <= 0.51);
  return numbersInText(text).filter((n) => !ok(n.value)).map((n) => n.raw);
}

const summarize = (out: unknown) => {
  const o = out as Record<string, unknown>;
  if (o?.error) return String(o.error);
  if (typeof o?.matched === 'number') return `${o.matched} találat`;
  if (o?.name && o?.role) return `${o.name} (${o.role})`;
  if (Array.isArray(o?.rows)) return `${(o.rows as unknown[]).length} sor`;
  if (Array.isArray(o?.sites)) return `${(o.sites as unknown[]).length} telephely`;
  if (o?.order) return 'fuvar adatai';
  if (typeof o?.anomalies === 'number') return `${o.anomalies} eltérés`;
  if (o?.key) return String(o.title ?? o.key);
  return 'ok';
};

export async function ask(opts: {
  client: MessagesClient;
  ctx: Ctx;
  question: string;
  history?: { q: string; a: string }[];
  model?: string;
  onEvent?: (e: AssistantEvent) => void;
  trace?: AskTrace;
}): Promise<{ answer: string; cited: string[]; rejected: string[]; unverified: string[]; steps: number; usage: { input: number; output: number } }> {
  const { client, ctx, question, history = [], model = DEFAULT_MODEL, onEvent = () => {}, trace } = opts;
  const messages: Anthropic.MessageParam[] = [];
  for (const h of history.slice(-4)) messages.push({ role: 'user', content: h.q }, { role: 'assistant', content: h.a });
  messages.push({ role: 'user', content: question });
  const tools = [...toolDefinitions(), SUBMIT];
  const seenText: string[] = [];
  const known: number[] = [];
  let steps = 0, corrected = false;
  const usage = { input: 0, output: 0 };

  for (let turn = 0; turn < MAX_STEPS + 4; turn++) {
    const call = () => client.messages.create({ model, max_tokens: 2000, system: SYSTEM, tools, tool_choice: { type: 'auto' }, messages });
    const res = trace ? await trace.llm({ turn: turn + 1, model, lastMessage: messages[messages.length - 1].content }, call) : await call();
    usage.input += res.usage.input_tokens; usage.output += res.usage.output_tokens;
    messages.push({ role: 'assistant', content: res.content as Anthropic.ContentBlockParam[] });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const submit = uses.find((u) => u.name === SUBMIT.name);

    if (submit) {
      const inp = submit.input as { answer?: string; cited?: string[] };
      const answer = String(inp.answer ?? '').trim();
      const all = seenText.join('\n');
      const cited = (inp.cited ?? []).filter((c) => all.includes(c));
      const rejected = (inp.cited ?? []).filter((c) => !all.includes(c));
      const unverified = unverifiedNumbers(answer, known);
      const sendBack = (unverified.length > 0 || rejected.length > 0) && !corrected;
      trace?.guard({ unverified, rejected, sentBack: sendBack });
      if (sendBack) {
        corrected = true;
        messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: submit.id, is_error: true, content: `A válasz nem ment ki. ${unverified.length ? `Ezek a számok nem szerepelnek egyetlen eszköz kimenetében sem: ${unverified.join(', ')}. Csak eszközből kapott számot írj, vagy kérd le a hiányzó adatot.` : ''} ${rejected.length ? `Ezeket a hivatkozásokat nem eszközből kaptad: ${rejected.join(', ')}.` : ''} Javítsd, és hívd újra a submit_answer eszközt.` }] });
        onEvent({ t: 'step', tool: 'ellenőrzés', input: {}, summary: `${unverified.length} ellenőrizhetetlen szám, ${rejected.length} hivatkozás – javításra visszaküldve` });
        continue;
      }
      onEvent({ t: 'answer', text: answer, cited, rejected, unverified, corrected });
      return { answer, cited, rejected, unverified, steps, usage };
    }
    if (!uses.length) {
      messages.push({ role: 'user', content: 'Válaszolj a submit_answer eszközzel.' });
      continue;
    }
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      steps++;
      const out = steps > MAX_STEPS ? { error: 'Elérted a lépéskorlátot, most válaszolj a submit_answer eszközzel.' } : (trace ? trace.tool(u.name, u.input, () => runTool(ctx, u.name, u.input)) : runTool(ctx, u.name, u.input));
      const text = JSON.stringify(out);
      seenText.push(text);
      collectNumbers(out, known);
      onEvent({ t: 'step', tool: u.name, input: u.input, summary: summarize(out) });
      results.push({ type: 'tool_result', tool_use_id: u.id, content: text });
    }
    messages.push({ role: 'user', content: results });
  }
  const msg = 'Az asszisztens nem jutott válaszig a lépéskorláton belül.';
  onEvent({ t: 'error', message: msg });
  return { answer: '', cited: [], rejected: [], unverified: [], steps, usage };
}
