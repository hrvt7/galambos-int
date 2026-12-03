import { PACKAGING_TYPES, typeByCode } from '../masterdata';
import type {
  Customer,
  Direction,
  Finding,
  Movement,
  ReconciliationResult,
  Statement,
  TypeAlias,
  TypeBalance,
} from '../types';
import { DIRECTION_SIGN } from '../types';
import { ledgerAt, pendingWashRejects } from './ledger';
import { sumEur, valueEur } from './value';

/** Hours before period end within which a missing document counts as a cut-off timing difference. */
export const CUTOFF_WINDOW_DAYS = 2;

interface DocLine {
  docNo: string;
  date: string;
  direction: Direction;
  typeCode: string;
  qty: number;
  movementId?: string;
}

const KIND_TO_DIRECTION: Partial<Record<Movement['kind'], Direction>> = {
  receipt: 'receipt',
  dispatch: 'dispatch',
  scrap_report: 'scrap',
};

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export interface ReconcileInput {
  customer: Customer;
  opening: Record<string, number>; // our balance before the movement history starts
  movements: Movement[];
  statement: Statement;
  aliases: TypeAlias[];
}

export function reconcile(input: ReconcileInput): ReconciliationResult {
  const { customer, opening, movements, statement, aliases } = input;
  const { periodFrom, periodTo } = statement;
  const findings: Finding[] = [];

  // 1. Resolve customer codes via approved aliases (exact internal code also accepted).
  const aliasMap = new Map(
    aliases
      .filter((a) => a.customerId === customer.id && a.status === 'approved')
      .map((a) => [a.aliasCode, a.typeCode] as const),
  );
  const resolve = (code: string): string | undefined =>
    aliasMap.get(code) ?? (PACKAGING_TYPES.some((t) => t.code === code) ? code : undefined);

  const unresolvedCodes = [
    ...new Set(
      [...statement.summary.map((s) => s.customerCode), ...statement.details.map((d) => d.customerCode)].filter(
        (c) => !resolve(c),
      ),
    ),
  ];

  // 2. Arithmetic check on the statement itself (catches extraction errors).
  const arithmeticErrors = statement.summary
    .filter((s) => s.opening + s.received - s.returned - s.scrapped !== s.closing)
    .map((s) => s.customerCode);

  // 3. Document-level matching inside the period.
  const ours: DocLine[] = movements
    .filter((m) => m.date >= periodFrom && m.date <= periodTo && m.docNo && KIND_TO_DIRECTION[m.kind])
    .map((m) => ({
      docNo: m.docNo!,
      date: m.date,
      direction: KIND_TO_DIRECTION[m.kind]!,
      typeCode: m.typeCode,
      qty: m.qty,
      movementId: m.id,
    }));
  const theirs: DocLine[] = statement.details
    .map((d) => ({ ...d, typeCode: resolve(d.customerCode) ?? '' }))
    .filter((d) => d.typeCode !== ''); // unresolved rows wait for alias approval

  const docNos = [...new Set([...ours.map((l) => l.docNo), ...theirs.map((l) => l.docNo)])].sort();
  const cutoffFrom = addDays(periodTo, -(CUTOFF_WINDOW_DAYS - 1));

  const push = (f: Omit<Finding, 'amountEur'>) =>
    findings.push({ ...f, amountEur: valueEur(f.typeCode, f.qty) });

  for (const docNo of docNos) {
    const our = ours.filter((l) => l.docNo === docNo);
    const their = theirs.filter((l) => l.docNo === docNo);

    if (their.length === 0) {
      for (const l of our) {
        const sign = DIRECTION_SIGN[l.direction];
        const cls =
          l.direction === 'scrap'
            ? 'scrap_unbooked'
            : l.date >= cutoffFrom
              ? 'cutoff_timing'
              : 'missing_delivery_note';
        push({
          class: cls,
          typeCode: l.typeCode,
          qty: -sign * l.qty,
          docNo,
          evidence: [docNo, l.movementId!],
          note:
            cls === 'cutoff_timing'
              ? `${docNo} (${l.date}) az időszak utolsó ${CUTOFF_WINDOW_DAYS} napjában kelt, az ügyfél valószínűleg a következő hónapra könyveli.`
              : cls === 'scrap_unbooked'
                ? `A ${docNo} selejtjegyzőkönyv nem szerepel az ügyfél kimutatásában.`
                : `A ${docNo} bizonylat (${l.date}) hiányzik az ügyfél kimutatásából.`,
        });
      }
      continue;
    }

    if (our.length === 0) {
      for (const l of their) {
        push({
          class: 'unknown_document',
          typeCode: l.typeCode,
          qty: DIRECTION_SIGN[l.direction] * l.qty,
          docNo,
          evidence: [docNo],
          note: `Az ügyfél kimutatásában szereplő ${docNo} bizonylat nálunk nem található ebben az időszakban.`,
        });
      }
      continue;
    }

    // Both sides have the document. Matching runs in four passes so that one error
    // cannot be mistaken for another (e.g. a type swap must not look like a duplicate).
    const remainingTheirs = [...their];
    const take = (t: DocLine) => remainingTheirs.splice(remainingTheirs.indexOf(t), 1);
    const matched: DocLine[] = [];
    let unmatchedOurs: DocLine[] = [];

    // Pass A: exact match (type, direction, qty).
    for (const l of our) {
      const exact = remainingTheirs.find((t) => t.typeCode === l.typeCode && t.direction === l.direction && t.qty === l.qty);
      if (exact) {
        take(exact);
        matched.push(l);
      } else unmatchedOurs.push(l);
    }

    // Pass B: same type, different qty.
    unmatchedOurs = unmatchedOurs.filter((l) => {
      const sameType = remainingTheirs.find((t) => t.typeCode === l.typeCode && t.direction === l.direction);
      if (!sameType) return true;
      take(sameType);
      matched.push(l);
      push({
        class: 'qty_mismatch',
        typeCode: l.typeCode,
        qty: DIRECTION_SIGN[l.direction] * (sameType.qty - l.qty),
        docNo,
        evidence: [docNo, l.movementId!],
        note: `${docNo}: nálunk ${l.qty} db, az ügyfélnél ${sameType.qty} db.`,
      });
      return false;
    });

    // Pass C: same family, same qty, different type → booked under the wrong type code.
    for (const l of unmatchedOurs) {
      const sign = DIRECTION_SIGN[l.direction];
      const swap = remainingTheirs.find(
        (t) =>
          t.direction === l.direction &&
          t.qty === l.qty &&
          typeByCode(t.typeCode).family === typeByCode(l.typeCode).family,
      );
      if (swap) {
        remainingTheirs.splice(remainingTheirs.indexOf(swap), 1);
        push({
          class: 'type_code_mismatch',
          typeCode: l.typeCode,
          counterpartTypeCode: swap.typeCode,
          qty: -sign * l.qty,
          docNo,
          evidence: [docNo, l.movementId!],
          note: `${docNo}: ${l.qty} db ${l.typeCode} az ügyfélnél ${swap.typeCode} típuson szerepel.`,
        });
        push({
          class: 'type_code_mismatch',
          typeCode: swap.typeCode,
          counterpartTypeCode: l.typeCode,
          qty: sign * l.qty,
          docNo,
          evidence: [docNo, l.movementId!],
          note: `${docNo}: az ügyfél ${swap.typeCode} típusra könyvelte, ami nálunk ${l.typeCode}.`,
        });
      } else {
        push({
          class: 'missing_delivery_note',
          typeCode: l.typeCode,
          qty: -sign * l.qty,
          docNo,
          evidence: [docNo, l.movementId!],
          note: `${docNo} ${l.typeCode} sora hiányzik az ügyfél kimutatásából.`,
        });
      }
    }
    // Pass D: leftover customer rows identical to a line already matched → duplicate entry.
    for (const t of [...remainingTheirs]) {
      const twin = matched.find((m) => m.typeCode === t.typeCode && m.direction === t.direction && m.qty === t.qty);
      if (!twin) continue;
      take(t);
      push({
        class: 'duplicate_line',
        typeCode: t.typeCode,
        qty: DIRECTION_SIGN[t.direction] * t.qty,
        docNo,
        evidence: [docNo, twin.movementId!],
        note: `${docNo} kétszer szerepel az ügyfél kimutatásában (${t.qty} db többlet).`,
      });
    }
    for (const t of remainingTheirs) {
      push({
        class: 'unknown_document',
        typeCode: t.typeCode,
        qty: DIRECTION_SIGN[t.direction] * t.qty,
        docNo,
        evidence: [docNo],
        note: `${docNo}: az ügyfél ${t.qty} db ${t.typeCode} sort tüntet fel, ami nálunk nincs.`,
      });
    }
  }

  // 4. Wash rejects not yet reported to the customer at period end.
  const pending = pendingWashRejects(movements, periodTo);
  for (const [typeCode, qty] of Object.entries(pending)) {
    if (qty <= 0) continue;
    const rejectIds = movements
      .filter((m) => m.kind === 'wash_reject' && m.typeCode === typeCode && m.date <= periodTo)
      .slice(-5)
      .map((m) => m.id);
    push({
      class: 'wash_reject_pending',
      typeCode,
      qty,
      evidence: rejectIds,
      note: `${qty} db mosáskor kiselejtezve, de selejtjegyzőkönyv még nem ment ki róla az időszak végéig.`,
    });
  }

  // 5. Balance comparison per type, residual → unexplained.
  const ourClosing = ledgerAt(opening, movements, periodTo);
  const customerClosing: Record<string, number> = {};
  for (const s of statement.summary) {
    const t = resolve(s.customerCode);
    if (t) customerClosing[t] = (customerClosing[t] ?? 0) + s.closing;
  }

  const balances: TypeBalance[] = [];
  for (const { code } of PACKAGING_TYPES) {
    if (ourClosing[code] === undefined && customerClosing[code] === undefined) continue;
    const ours = ourClosing[code] ?? 0;
    const theirsClosing = customerClosing[code] ?? 0;
    const diff = theirsClosing - ours;
    const explained = findings.filter((f) => f.typeCode === code).reduce((a, f) => a + f.qty, 0);
    const residual = diff - explained;
    const tolerance = Math.max(customer.toleranceMinQty, Math.round((Math.abs(ours) * customer.tolerancePct) / 100));
    if (Math.abs(residual) > tolerance) {
      push({
        class: 'unexplained',
        typeCode: code,
        qty: residual,
        evidence: [],
        note: `${residual > 0 ? '+' : ''}${residual} db eltérés, amit egyik szabály sem magyaráz. Az agent vizsgálja.`,
      });
    }
    balances.push({
      typeCode: code,
      ourClosing: ours,
      customerClosing: theirsClosing,
      diff,
      explained,
      residual,
      diffEur: valueEur(code, diff),
      explainedEur: valueEur(code, explained),
    });
  }

  return {
    customerId: customer.id,
    periodFrom,
    periodTo,
    balances,
    findings,
    unresolvedCodes,
    arithmeticErrors,
  };
}

/** Gross discrepancy value: every finding counted by absolute value. */
export function totals(r: ReconciliationResult) {
  const abs = (s: string) => s.replace('-', '');
  const explainedEur = sumEur(r.findings.filter((f) => f.class !== 'unexplained').map((f) => abs(f.amountEur)));
  const unexplainedEur = sumEur(r.findings.filter((f) => f.class === 'unexplained').map((f) => abs(f.amountEur)));
  return { grossEur: sumEur([explainedEur, unexplainedEur]), explainedEur, unexplainedEur };
}
