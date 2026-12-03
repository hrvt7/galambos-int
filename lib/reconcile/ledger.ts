import type { Movement, MovementKind } from '../types';

// Mirrors the SQL view v_ledger_period: our balance per type at the end of a day.
const LEDGER_EFFECT: Record<MovementKind, (qty: number) => number> = {
  receipt: (q) => q,
  dispatch: (q) => -q,
  wash_reject: (q) => -q,
  scrap_report: () => 0, // informational towards the customer; stock already left at wash_reject
  correction: (q) => q, // signed
};

export function ledgerAt(
  opening: Record<string, number>,
  movements: Movement[],
  untilInclusive: string,
): Record<string, number> {
  const bal: Record<string, number> = { ...opening };
  for (const m of movements) {
    if (m.date > untilInclusive) continue;
    bal[m.typeCode] = (bal[m.typeCode] ?? 0) + LEDGER_EFFECT[m.kind](m.qty);
  }
  return bal;
}

/** Wash rejects not yet covered by a scrap report, per type, up to a date. */
export function pendingWashRejects(movements: Movement[], untilInclusive: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of movements) {
    if (m.date > untilInclusive) continue;
    if (m.kind === 'wash_reject') out[m.typeCode] = (out[m.typeCode] ?? 0) + m.qty;
    if (m.kind === 'scrap_report') out[m.typeCode] = (out[m.typeCode] ?? 0) - m.qty;
  }
  return out;
}
