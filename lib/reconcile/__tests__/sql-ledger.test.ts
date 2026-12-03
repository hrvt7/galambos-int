// The SQL ledger (migration) must agree with the TypeScript ledger to the piece.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { generate } from '../../../scripts/generate';
import { seedSql } from '../../../scripts/seed-sql';
import { ledgerAt, pendingWashRejects } from '../ledger';

const ds = generate();
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync('supabase/migrations/20261203000001_schema.sql', 'utf8'));
  await db.exec(seedSql(ds));
  await db.exec(seedSql(ds)); // seed is idempotent
}, 30_000);

describe('SQL ledger', () => {
  it.each(['2026-09-30', '2026-10-31', ds.periodTo])('ledger_at matches TypeScript at %s', async (day) => {
    const { rows } = await db.query<{ type_code: string; balance: number }>('select * from ledger_at($1, $2) order by 1', [ds.customerId, day]);
    const ts = ledgerAt(ds.opening, ds.movements, day);
    expect(Object.fromEntries(rows.map((r) => [r.type_code, r.balance]))).toEqual(ts);
  });

  it('v_ledger_daily closing on the last day equals ledger_at', async () => {
    const { rows } = await db.query<{ type_code: string; closing: number }>(
      `select distinct on (type_code) type_code, closing from v_ledger_daily
       where customer_id = $1 and date <= $2 order by type_code, date desc`,
      [ds.customerId, ds.periodTo],
    );
    expect(Object.fromEntries(rows.map((r) => [r.type_code, r.closing]))).toEqual(ledgerAt(ds.opening, ds.movements, ds.periodTo));
  });

  it('pending_wash_rejects matches TypeScript', async () => {
    const { rows } = await db.query<{ type_code: string; qty: number }>('select * from pending_wash_rejects($1, $2)', [ds.customerId, ds.periodTo]);
    const ts = pendingWashRejects(ds.movements, ds.periodTo);
    for (const r of rows) expect(r.qty).toBe(ts[r.type_code]);
  });

  it('arithmetic_ok is computed by the database', async () => {
    await db.exec(`insert into customer_statements (customer_id, period_from, period_to) values ('${ds.customerId}', '2026-11-01', '2026-11-30')`);
    await db.exec(`insert into statement_lines (statement_id, customer_code, opening, received, returned, scrapped, closing)
      select max(id), 'x', 10, 5, 3, 1, 11 from customer_statements union all select max(id), 'y', 10, 5, 3, 1, 12 from customer_statements`);
    const { rows } = await db.query<{ customer_code: string; arithmetic_ok: boolean }>('select customer_code, arithmetic_ok from statement_lines order by 1');
    expect(rows).toEqual([{ customer_code: 'x', arithmetic_ok: true }, { customer_code: 'y', arithmetic_ok: false }]);
  });
});
