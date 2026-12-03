// Domain types for GöngyölegKontroll.
// All quantities are integers (pieces). Money is computed only in lib/reconcile/value.ts with decimal.js.

export type Direction = 'receipt' | 'dispatch' | 'scrap';

/** Effect of a document direction on the packaging balance held by Galambos. */
export const DIRECTION_SIGN: Record<Direction, 1 | -1> = {
  receipt: 1, // dirty packaging arrives from the customer
  dispatch: -1, // clean packaging goes back (JIT)
  scrap: -1, // scrap report: customer writes the pieces off
};

export type MovementKind =
  | 'receipt'
  | 'dispatch'
  | 'wash_reject' // rejected on the washing line: leaves usable stock immediately
  | 'scrap_report' // formal scrap report sent to the customer (no ledger effect on our side)
  | 'correction'; // stocktake correction, signed qty

export interface PackagingType {
  code: string;
  name: string;
  family: 'KLT' | 'GLT' | 'GBOX';
  unitValueEur: number; // estimate, labelled as such in the UI
}

export interface Customer {
  id: string;
  name: string;
  industry: string;
  tolerancePct: number; // e.g. 0.5 (= 0.5 %)
  toleranceMinQty: number; // e.g. 2 pieces
}

/** One line of the simulated WaProM export. */
export interface Movement {
  id: string;
  customerId: string;
  date: string; // YYYY-MM-DD
  kind: MovementKind;
  typeCode: string;
  qty: number; // positive, except correction (signed)
  docNo?: string;
}

export interface WashRun {
  id: string;
  customerId: string;
  date: string;
  machine: string;
  typeCode: string;
  washedQty: number;
  rejectedQty: number;
}

export interface TypeAlias {
  customerId: string;
  aliasCode: string;
  typeCode: string;
  status: 'proposed' | 'approved' | 'rejected';
}

/** One document line as the customer lists it in their monthly statement. */
export interface StatementDetail {
  docNo: string;
  date: string;
  direction: Direction;
  customerCode: string;
  qty: number;
}

export interface StatementSummaryLine {
  customerCode: string;
  opening: number;
  received: number;
  returned: number;
  scrapped: number;
  closing: number;
}

export interface Statement {
  customerId: string;
  periodFrom: string;
  periodTo: string;
  summary: StatementSummaryLine[];
  details: StatementDetail[];
}

export type DiscrepancyClass =
  | 'cutoff_timing'
  | 'missing_delivery_note'
  | 'duplicate_line'
  | 'type_code_mismatch'
  | 'qty_mismatch'
  | 'scrap_unbooked'
  | 'wash_reject_pending'
  | 'unknown_document'
  | 'unexplained';

export interface Finding {
  class: DiscrepancyClass;
  typeCode: string;
  /** Signed contribution to (customer closing − our closing), in pieces. */
  qty: number;
  amountEur: string; // 2 decimals, from decimal.js
  docNo?: string;
  counterpartTypeCode?: string; // for type_code_mismatch
  evidence: string[]; // movement ids / document numbers
  note: string; // deterministic, human-readable reason
}

export interface TypeBalance {
  typeCode: string;
  ourClosing: number;
  customerClosing: number;
  diff: number; // customer − ours
  explained: number;
  residual: number;
  diffEur: string;
  explainedEur: string;
}

export interface ReconciliationResult {
  customerId: string;
  periodFrom: string;
  periodTo: string;
  balances: TypeBalance[];
  findings: Finding[];
  unresolvedCodes: string[]; // customer codes with no approved alias → AI alias proposal
  arithmeticErrors: string[]; // summary lines where opening + in − out ≠ closing
}

/** Ground truth written by the generator, used only for evaluation. */
export interface InjectedError {
  class: DiscrepancyClass | 'real_loss';
  typeCode: string;
  qty: number; // signed contribution to (customer − ours)
  docNo?: string;
}
