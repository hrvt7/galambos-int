// Turns generated rows into INSERT statements (for PGlite tests and SQL seeding).
type Val = string | number | boolean | null | string[];

const lit = (v: Val): string => {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return v.length ? `array[${v.map((x) => lit(x)).join(',')}]::text[]` : `'{}'::text[]`;
  return `'${v.replace(/'/g, "''")}'`;
};

export function insertSql(table: string, rows: Record<string, Val>[], schema = 'gi', chunk = 500): string[] {
  if (!rows.length) return [];
  const cols = Object.keys(rows[0]);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const values = rows.slice(i, i + chunk).map((r) => `(${cols.map((c) => lit(r[c])).join(',')})`).join(',\n');
    out.push(`insert into ${schema}.${table} (${cols.join(', ')}) values\n${values};`);
  }
  return out;
}
