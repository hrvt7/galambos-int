import type { Finding, InjectedError } from './types';

export interface EvalResult {
  truePositives: number;
  falsePositives: Finding[];
  missed: InjectedError[];
  precision: number;
  recall: number;
}

// A finding matches an injected error on class + type (+ document number where one exists).
// The engine reports a real loss as 'unexplained' — classifying it is the agent's job.
const matches = (f: Finding, e: InjectedError) => {
  const cls = e.class === 'real_loss' ? 'unexplained' : e.class;
  return f.class === cls && f.typeCode === e.typeCode && f.qty === e.qty && (e.docNo ? f.docNo === e.docNo : true);
};

export function evaluate(findings: Finding[], injected: InjectedError[]): EvalResult {
  const pool = [...findings];
  const missed: InjectedError[] = [];
  let tp = 0;
  for (const e of injected) {
    const hit = pool.find((f) => matches(f, e));
    if (hit) {
      pool.splice(pool.indexOf(hit), 1);
      tp++;
    } else missed.push(e);
  }
  return {
    truePositives: tp,
    falsePositives: pool,
    missed,
    precision: findings.length ? tp / findings.length : 1,
    recall: injected.length ? tp / injected.length : 1,
  };
}
