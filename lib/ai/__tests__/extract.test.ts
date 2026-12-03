import { describe, expect, it } from 'vitest';
import { generate } from '../../../scripts/generate';
import { renderStatementXlsx, xlsxToText } from '../../../scripts/render/xlsx';
import { ALIASES, CUSTOMERS } from '../../masterdata';
import { reconcile } from '../../reconcile/engine';
import { evaluate } from '../../eval';
import { extractStatement, type MessagesClient } from '../extract';
import { proposeAlias } from '../alias';

const ds = generate();
const customer = CUSTOMERS[0];

/** Fake client that answers with a fixed tool input (or a sequence of them). */
const fake = (...answers: unknown[]): MessagesClient & { calls: unknown[] } => {
  const calls: unknown[] = [];
  return {
    calls,
    messages: {
      create: async (params) => {
        calls.push(params);
        const input = answers[Math.min(calls.length - 1, answers.length - 1)];
        return {
          content: [{ type: 'tool_use', id: `tu_${calls.length}`, name: 'x', input, caller: { type: 'direct' } } as never],
          usage: { input_tokens: 1000, output_tokens: 500 } as never,
        };
      },
    },
  };
};
const perfect = () => ({
  periodFrom: ds.statement.periodFrom,
  periodTo: ds.statement.periodTo,
  summary: ds.statement.summary.map((s) => ({ ...s, confidence: 0.97 })),
  details: ds.statement.details,
});

describe('XLSX rendering', () => {
  it('the customer file contains every document number and code', async () => {
    const text = await xlsxToText(await renderStatementXlsx(ds.statement, customer.name));
    for (const d of ds.statement.details) expect(text).toContain(d.docNo);
    expect(text).toContain('6280 KLT kék');
  });
});

describe('extractStatement', () => {
  it('a correct transcription passes every check and reconciles to the same findings', async () => {
    const client = fake(perfect());
    const r = await extractStatement({ client, customerId: customer.id, input: { kind: 'text', text: 'x' } });
    expect(r.status).toBe('extracted');
    expect(r.issues).toEqual([]);
    const rec = reconcile({ customer, opening: ds.opening, movements: ds.movements, statement: r.statement, aliases: ALIASES });
    expect(evaluate(rec.findings, ds.injected).recall).toBe(1);
  });

  it('offers the tool and sends the document text', async () => {
    const client = fake(perfect());
    await extractStatement({ client, customerId: customer.id, input: { kind: 'text', text: 'SZL-BE-4148' } });
    const p = client.calls[0] as { tools: { name: string }[]; messages: { content: { text: string }[] }[] };
    expect(p.tools.map((t) => t.name)).toEqual(['submit_statement']);
    expect(p.messages[0].content[0].text).toContain('SZL-BE-4148');
  });

  it('a misread number is caught by code, not trusted', async () => {
    const bad = perfect();
    bad.summary[0] = { ...bad.summary[0], closing: bad.summary[0].closing + 10 };
    const r = await extractStatement({ client: fake(bad), customerId: customer.id, input: { kind: 'text', text: 'x' } });
    expect(r.status).toBe('needs_review');
    expect(r.issues.join(' ')).toContain('≠ záró');
  });

  it('a dropped detail row is caught against the summary', async () => {
    const bad = perfect();
    bad.details = bad.details.slice(1);
    const r = await extractStatement({ client: fake(bad), customerId: customer.id, input: { kind: 'text', text: 'x' } });
    expect(r.status).toBe('needs_review');
  });

  it('an answer that breaks the schema gets one correction round', async () => {
    const broken = { ...perfect(), periodFrom: '2026.11.01' };
    const client = fake(broken, perfect());
    const r = await extractStatement({ client, customerId: customer.id, input: { kind: 'text', text: 'x' } });
    expect(client.calls).toHaveLength(2);
    expect(r.status).toBe('extracted');
    expect(r.usage).toEqual({ inputTokens: 2000, outputTokens: 1000, calls: 2 });
  });

  it('a prose answer gets one nudge to call the tool', async () => {
    let n = 0;
    const client: MessagesClient = {
      messages: {
        create: async () => {
          n++;
          const content = n === 1
            ? [{ type: 'text', text: 'Íme az átirat…' }]
            : [{ type: 'tool_use', id: 'tu', name: 'submit_statement', input: perfect(), caller: { type: 'direct' } }];
          return { content: content as never, usage: { input_tokens: 10, output_tokens: 5 } as never };
        },
      },
    };
    const r = await extractStatement({ client, customerId: customer.id, input: { kind: 'text', text: 'x' } });
    expect(n).toBe(2);
    expect(r.status).toBe('extracted');
  });

  it('gives up after two schema failures instead of guessing', async () => {
    await expect(
      extractStatement({ client: fake({ nonsense: true }), customerId: customer.id, input: { kind: 'text', text: 'x' } }),
    ).rejects.toThrow();
  });
});

describe('proposeAlias', () => {
  it('returns a proposed (not approved) alias', async () => {
    const r = await proposeAlias({
      client: fake({ aliasCode: '4315 KLT ZÖLD', typeCode: 'KLT4315', confidence: 0.9, reason: 'Méret egyezik.' }),
      customerId: customer.id,
      aliasCode: '4315 KLT ZÖLD',
      approvedAliases: ALIASES,
      rowsWithCode: [],
    });
    expect(r.alias).toEqual({ customerId: customer.id, aliasCode: '4315 KLT ZÖLD', typeCode: 'KLT4315', status: 'proposed' });
  });

  it('rejects a type code that does not exist', async () => {
    const r = await proposeAlias({
      client: fake({ aliasCode: 'X', typeCode: 'KLT9999', confidence: 0.9, reason: '…' }),
      customerId: customer.id,
      aliasCode: 'X',
      approvedAliases: ALIASES,
      rowsWithCode: [],
    });
    expect(r.alias).toBeNull();
  });
});
