import { describe, expect, it } from 'vitest';
import { aiSuggester } from '../import/ai-suggest';
import { importTable } from '../import/pipeline';
import { parseCsv } from '../import/parse';

describe('AI mapping suggester (fake client)', () => {
  it('maps unknown Slovak headers, and the pipeline still type-checks the proposals', async () => {
    let seen = '';
    const fake = { messages: { create: async (p: any) => {
      seen = JSON.stringify(p.messages);
      return { usage: { input_tokens: 1, output_tokens: 1 } as any, content: [{ type: 'tool_use', id: 't', name: 'submit_mapping', input: { mapping: [
        { header: 'Číslo zákazky', field: 'id' }, { header: 'Zákazník', field: 'customer_id' }, { header: 'Nakládka', field: 'origin_id' },
        { header: 'Vykládka', field: 'destination_id' }, { header: 'Dátum', field: 'planned_pickup' }, { header: 'Cena', field: 'customer_price' },
        { header: 'Mena', field: 'customer_currency' }, { header: 'Vodič', field: 'distance_km' }, // wrong type → must be refused
      ] } }] } as any;
    } } };
    const t = parseCsv('Číslo zákazky;Zákazník;Nakládka;Vykládka;Dátum;Cena;Mena;Vodič\nZ-1;C001;WH-GYR;LOC-C002;03.11.2026;1 250,00;EUR;Novák\n');
    const res = await importTable(t, { entity: 'transport_orders', suggest: aiSuggester(fake) });
    expect(seen).toContain('Číslo zákazky');
    expect(res.missingRequired).toEqual([]);
    expect(res.mapping.find((m) => m.header === 'Vodič')!.field).toBeNull();
    expect(res.records[0]).toMatchObject({ id: 'Z-1', customer_price: '1250.00', planned_pickup: '2026-11-03' });
  });
});
