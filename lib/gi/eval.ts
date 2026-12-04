// Measures the rule engine against the synthetic dataset's ground truth.
// A hit = same anomaly type and same reference id. Everything else the engine reports is a false positive.
import type { Anomaly } from './rules';
import type { GroundTruth } from './generator';

export interface TypeScore {
  type: string;
  expected: number;
  found: number;
  truePositives: number;
  falsePositives: string[];
  missed: string[];
  precision: number;
  recall: number;
}
export interface EvalResult {
  byType: TypeScore[];
  total: { expected: number; found: number; truePositives: number; precision: number; recall: number };
  noiseFlagged: string[]; // noise rows (legit look-alikes) the engine wrongly flagged
}

export function evaluate(anomalies: Anomaly[], groundTruth: GroundTruth[], noise: { type: string; ref_id: string }[] = []): EvalResult {
  const key = (t: string, id: string) => `${t}|${id}`;
  const gt = new Set(groundTruth.map((g) => key(g.type, g.ref_id)));
  const found = new Set(anomalies.map((a) => key(a.type, a.ref_id)));
  const types = [...new Set([...groundTruth.map((g) => g.type), ...anomalies.map((a) => a.type)])].sort();
  const byType: TypeScore[] = types.map((type) => {
    const exp = groundTruth.filter((g) => g.type === type).map((g) => g.ref_id);
    const got = [...new Set(anomalies.filter((a) => a.type === type).map((a) => a.ref_id))];
    const tp = got.filter((id) => gt.has(key(type, id)));
    return {
      type,
      expected: exp.length,
      found: got.length,
      truePositives: tp.length,
      falsePositives: got.filter((id) => !gt.has(key(type, id))),
      missed: exp.filter((id) => !found.has(key(type, id))),
      precision: got.length ? tp.length / got.length : 1,
      recall: exp.length ? tp.length / exp.length : 1,
    };
  });
  const sum = (f: (s: TypeScore) => number) => byType.reduce((a, s) => a + f(s), 0);
  const tp = sum((s) => s.truePositives), fnd = sum((s) => s.found), exp = sum((s) => s.expected);
  const flaggedOrders = new Set(anomalies.map((a) => a.ref_id));
  return {
    byType,
    total: { expected: exp, found: fnd, truePositives: tp, precision: fnd ? tp / fnd : 1, recall: exp ? tp / exp : 1 },
    noiseFlagged: noise.filter((n) => flaggedOrders.has(n.ref_id) && !groundTruth.some((g) => g.ref_id === n.ref_id)).map((n) => `${n.type}:${n.ref_id}`),
  };
}
