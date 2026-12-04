// Credit notes (sztornó, jóváíró számla). A cancelled invoice and its credit note drop out of billing; a re-issue
// after a cancellation is not a duplicate; a partial credit note nets against the order it names. Both directions:
// what is legal must not be flagged, what is still wrong must still be found.
import { describe, expect, it } from 'vitest';
import { AS_OF, generateGi } from '../generator';
import { runRules, type Tables } from '../rules';
import { hardDataset } from '../hard';
import { parseCsv } from '../import/parse';
import { importTable, splitInvoices } from '../import/pipeline';

type Row = Record<string, unknown>;
const clone = (t: Tables): Tables => JSON.parse(JSON.stringify(t));
const run = (t: Tables) => runRules(t, { asOf: AS_OF });
const money = (cents: number) => (cents / 100).toFixed(2);
const cents = (v: unknown) => Math.round(Number(v) * 100);

/** Adds an invoice with the given lines; returns its id. */
function addInvoice(t: Tables, head: Row, lines: { order_id: string | null; kind: string; amountC: number }[]): string {
  const id = `INV-T${String(t.invoices.length + 1).padStart(5, '0')}`;
  t.invoices.push({ id, org_id: 'demo', source: 'test', extraction_confidence: '1.000', ...head, net_total: money(lines.reduce((s, l) => s + l.amountC, 0)) });
  lines.forEach((l, i) => t.invoice_lines.push({ id: `${id}#${i + 1}`, invoice_id: id, line_no: i + 1, order_id: l.order_id, kind: l.kind, description: '', quantity: '1', unit_price: money(l.amountC), amount: money(l.amountC) }));
  return id;
}
const later = (d: unknown, days: number) => new Date(Date.parse(String(d)) + days * 864e5).toISOString().slice(0, 10);

describe('cancellation (sztornó) and re-issue', () => {
  const base = generateGi().tables;
  const baseline = run(base);
  const count = (r: ReturnType<typeof run>, type: string) => r.anomalies.filter((a) => a.type === type).length;

  for (const dir of ['outbound', 'inbound'] as const) {
    it(`${dir}: a fully cancelled invoice re-issued with the same amount is not a duplicate, and nothing else changes`, () => {
      const t = clone(base);
      const orig = t.invoices.find((i) => i.direction === dir && (dir === 'outbound' || i.counterparty_type === 'subcontractor'))!;
      const lines = t.invoice_lines.filter((l) => l.invoice_id === orig.id);
      const head = { direction: orig.direction, counterparty_type: orig.counterparty_type, counterparty_id: orig.counterparty_id, currency: orig.currency, service_date: orig.service_date };
      addInvoice(t, { ...head, invoice_no: `${orig.invoice_no}-S`, issue_date: later(orig.issue_date, 3), document_type: 'credit_note', corrects_invoice_no: orig.invoice_no },
        lines.map((l) => ({ order_id: l.order_id as string, kind: String(l.kind), amountC: -cents(l.amount) })));
      addInvoice(t, { ...head, invoice_no: `${orig.invoice_no}-R`, issue_date: later(orig.issue_date, 4) },
        lines.map((l) => ({ order_id: l.order_id as string, kind: String(l.kind), amountC: cents(l.amount) })));
      const res = run(t);
      expect(count(res, 'duplicate_invoice')).toBe(count(baseline, 'duplicate_invoice'));
      expect(res.anomalies.length).toBe(baseline.anomalies.length);
      expect(res.insights.find((i) => i.type === 'cancelled_invoices')?.refs.length).toBe(1);
    });
  }

  it('a re-sent invoice without any cancellation is still a duplicate', () => {
    const t = clone(base);
    const orig = t.invoices.find((i) => i.direction === 'inbound' && i.counterparty_type === 'subcontractor')!;
    const lines = t.invoice_lines.filter((l) => l.invoice_id === orig.id);
    addInvoice(t, { direction: orig.direction, counterparty_type: orig.counterparty_type, counterparty_id: orig.counterparty_id, currency: orig.currency, service_date: orig.service_date, invoice_no: `${orig.invoice_no}-B`, issue_date: later(orig.issue_date, 5) },
      lines.map((l) => ({ order_id: l.order_id as string, kind: String(l.kind), amountC: cents(l.amount) })));
    expect(count(run(t), 'duplicate_invoice')).toBe(count(baseline, 'duplicate_invoice') + 1);
  });

  it('a cancellation that does not add up (partial) does not cancel the original', () => {
    const t = clone(base);
    const orig = t.invoices.find((i) => i.direction === 'inbound' && i.counterparty_type === 'subcontractor')!;
    const l = t.invoice_lines.find((x) => x.invoice_id === orig.id)!;
    addInvoice(t, { direction: orig.direction, counterparty_type: orig.counterparty_type, counterparty_id: orig.counterparty_id, currency: orig.currency, service_date: orig.service_date, invoice_no: `${orig.invoice_no}-J`, issue_date: later(orig.issue_date, 3), document_type: 'credit_note', corrects_invoice_no: orig.invoice_no },
      [{ order_id: l.order_id as string, kind: String(l.kind), amountC: -Math.round(cents(l.amount) / 2) }]);
    const res = run(t);
    expect(res.insights.find((i) => i.type === 'cancelled_invoices')?.refs.length ?? 0).toBe(0);
    expect(count(res, 'duplicate_invoice')).toBe(count(baseline, 'duplicate_invoice'));
  });
});

describe('partial credit notes net against the order', () => {
  const hard = hardDataset().tables;
  const hres = run(hard);
  const over = hres.anomalies.find((a) => a.type === 'subcontractor_overbilled')!;

  it('a credit note that refunds the overbilled amount clears the overbilling', () => {
    const t = clone(hard);
    const line = t.invoice_lines.find((l) => over.evidence.some((e) => e.source_table === 'invoice_lines' && e.source_id === l.id))
      ?? t.invoice_lines.find((l) => l.order_id === over.ref_id && t.invoices.find((i) => i.id === l.invoice_id)?.direction === 'inbound')!;
    const inv = t.invoices.find((i) => i.id === line.invoice_id)!;
    addInvoice(t, { direction: 'inbound', counterparty_type: inv.counterparty_type, counterparty_id: inv.counterparty_id, currency: over.currency, service_date: inv.service_date, invoice_no: `${inv.invoice_no}-J`, issue_date: later(inv.issue_date, 2), document_type: 'credit_note', corrects_invoice_no: inv.invoice_no },
      [{ order_id: over.ref_id, kind: 'freight', amountC: -cents(over.difference) }]);
    const res = run(t);
    expect(res.anomalies.find((a) => a.type === 'subcontractor_overbilled' && a.ref_id === over.ref_id)).toBeUndefined();
    expect(res.anomalies.filter((a) => a.type === 'duplicate_invoice').length).toBe(hres.anomalies.filter((a) => a.type === 'duplicate_invoice').length);
  });

  it('a credit note that refunds only half leaves the rest flagged', () => {
    const t = clone(hard);
    const inv = t.invoices.find((i) => i.direction === 'inbound' && t.invoice_lines.some((l) => l.invoice_id === i.id && l.order_id === over.ref_id))!;
    const halfC = Math.round(cents(over.difference) / 2);
    addInvoice(t, { direction: 'inbound', counterparty_type: inv.counterparty_type, counterparty_id: inv.counterparty_id, currency: over.currency, service_date: inv.service_date, invoice_no: `${inv.invoice_no}-J`, issue_date: later(inv.issue_date, 2), document_type: 'credit_note', corrects_invoice_no: inv.invoice_no },
      [{ order_id: over.ref_id, kind: 'freight', amountC: -halfC }]);
    const left = run(t).anomalies.find((a) => a.type === 'subcontractor_overbilled' && a.ref_id === over.ref_id);
    expect(left).toBeDefined();
    expect(cents(left!.difference)).toBe(cents(over.difference) - halfC);
  });
});

describe('import', () => {
  it('reads document type and the corrected invoice number, and marks a negative invoice as a credit note', async () => {
    const csv = [
      'Számlaszám;Irány;Partner típus;Partner;Kelt;Teljesítés;Deviza;Sor;Fuvar;Tétel típus;Nettó;Bizonylattípus;Helyesbített számla',
      'V-1;kimenő;vevő;C001;2026-10-01;2026-09-30;HUF;1;ORD-1;fuvardíj;100000;számla;',
      'V-1S;kimenő;vevő;C001;2026-10-03;2026-09-30;HUF;1;ORD-1;fuvardíj;-100000;sztornó;V-1',
      'V-2J;kimenő;vevő;C001;2026-10-05;2026-09-30;HUF;1;ORD-1;fuvardíj;-5000;;',
    ].join('\n');
    const res = await importTable(parseCsv(csv), { entity: 'invoice_lines' });
    expect(res.missingRequired).toEqual([]);
    expect(res.stats.errors).toBe(0);
    const { invoices } = splitInvoices(res.records, 'demo');
    const by = Object.fromEntries(invoices.map((i) => [i.invoice_no, i]));
    expect(by['V-1'].document_type).toBe('invoice');
    expect(by['V-1S']).toMatchObject({ document_type: 'credit_note', corrects_invoice_no: 'V-1' });
    expect(by['V-2J'].document_type).toBe('credit_note');
  });
});
