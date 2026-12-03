import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const pieces = z.number().int().nonnegative();

export const ExtractedStatement = z.object({
  periodFrom: isoDate,
  periodTo: isoDate,
  summary: z
    .array(
      z.object({
        customerCode: z.string().min(1).describe('A cikk kódja pontosan úgy, ahogy a dokumentumban áll'),
        opening: z.number().int(),
        received: pieces.describe('Az ügyfél által átadott (szennyes) mennyiség'),
        returned: pieces.describe('Az ügyfél által visszakapott (tiszta) mennyiség'),
        scrapped: pieces,
        closing: z.number().int(),
        confidence: z.number().min(0).max(1),
      }),
    )
    .min(1),
  details: z.array(
    z.object({
      docNo: z.string().min(1),
      date: isoDate,
      direction: z.enum(['receipt', 'dispatch', 'scrap']).describe('receipt = átadva/szennyes, dispatch = visszakapva/tiszta, scrap = selejt'),
      customerCode: z.string().min(1),
      qty: pieces,
    }),
  ),
});
export type ExtractedStatement = z.infer<typeof ExtractedStatement>;

export const AliasProposal = z.object({
  aliasCode: z.string(),
  typeCode: z.string().nullable().describe('Belső típuskód, vagy null, ha nem dönthető el'),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(400),
});
export type AliasProposal = z.infer<typeof AliasProposal>;

/** JSON Schema for the Claude tool definition, derived from the same Zod schema that validates the answer. */
export const toInputSchema = (schema: z.ZodType) => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest as { type: 'object'; [k: string]: unknown };
};
