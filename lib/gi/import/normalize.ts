// Step 3 of the import pipeline: typed values out of messy export strings.
// Every function returns { ok, value } or { ok:false, error } — it never guesses silently.

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = (error: string): Parsed<never> => ({ ok: false, error });

export const stripAccents = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normHeader = (s: string) => stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Which decimal separator a column uses, decided from all its values (a single "1,500" is ambiguous on its own). */
export function detectDecimal(values: string[]): ',' | '.' {
  let comma = 0, dot = 0;
  for (const raw of values) {
    const v = raw.replace(/[\s ]/g, '').replace(/[^\d.,-]/g, '');
    const lc = v.lastIndexOf(','), ld = v.lastIndexOf('.');
    if (lc > -1 && ld > -1) (lc > ld ? comma++ : dot++);
    else if (/,\d{1,2}$/.test(v)) comma++;
    else if (/\.\d{1,2}$/.test(v)) dot++;
    else if (/^\d{1,3}(\.\d{3})+$/.test(v)) comma++; // 1.234.567 → dot is thousands → comma decimal
    else if (/^\d{1,3}(,\d{3})+$/.test(v)) dot++;
  }
  return comma > dot ? ',' : '.';
}

export function parseNumber(raw: string, decimal: ',' | '.' = '.'): Parsed<number> {
  let v = raw.trim().replace(/[\s ']/g, '').replace(/(ft|huf|eur|€|km|perc|db)$/i, '').replace(/^(ft|huf|eur|€)/i, '');
  if (v === '') return bad('üres');
  let neg = false;
  if (/^\(.*\)$/.test(v)) { neg = true; v = v.slice(1, -1); }
  if (v.endsWith('-')) { neg = true; v = v.slice(0, -1); }
  if (decimal === ',') v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(v)) return bad(`nem szám: "${raw}"`);
  const n = Number(v);
  return ok(neg ? -n : n);
}

/** Money as a fixed 2-decimal string (the DB numeric format), via integer cents. */
export function parseMoney(raw: string, decimal: ',' | '.' = '.'): Parsed<string> {
  const n = parseNumber(raw, decimal);
  if (!n.ok) return n;
  return ok((Math.round(n.value * 100) / 100).toFixed(2));
}

const pad = (n: number) => String(n).padStart(2, '0');
function validYmd(y: number, mo: number, d: number) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Dates: 2026-11-03, 2026.11.03., 2026. 11. 03., 03.11.2026, 03/11/2026, Excel serial 46329, ISO timestamps. */
export function parseDate(raw: string): Parsed<string> {
  const v = raw.trim();
  if (!v) return bad('üres');
  let m: RegExpMatchArray | null;
  let y: number, mo: number, d: number;
  if ((m = v.match(/^(\d{4})[-./]\s?(\d{1,2})[-./]\s?(\d{1,2})\.?(?:[T\s].*)?$/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s.*)?$/))) [y, mo, d] = [+m[3], +m[2], +m[1]]; // European day-first
  else if (/^\d{5}(\.\d+)?$/.test(v)) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86400000);
    return ok(dt.toISOString().slice(0, 10));
  } else return bad(`ismeretlen dátumformátum: "${raw}"`);
  if (!validYmd(y, mo, d)) return bad(`érvénytelen dátum: "${raw}"`);
  return ok(`${y}-${pad(mo)}-${pad(d)}`);
}

/** Offset of a time zone at a given instant, in minutes (Europe/Budapest: +60 or +120). */
function tzOffsetMin(utcMs: number, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - utcMs) / 60000;
}

/** Timestamps. With an explicit Z/offset it is taken as is; a bare local time is read in `tz` (exports are local). */
export function parseTimestamp(raw: string, tz = 'Europe/Budapest'): Parsed<string> {
  const v = raw.trim();
  if (!v) return bad('üres');
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(v) && /\d{4}-\d{2}-\d{2}T/.test(v)) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? bad(`érvénytelen időpont: "${raw}"`) : ok(new Date(t).toISOString());
  }
  const time = v.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/);
  if (!time) return bad(`hiányzik az időpont: "${raw}"`);
  const date = parseDate(v.slice(0, time.index).trim().replace(/[T,]$/, '').trim());
  if (!date.ok) return date;
  const [y, mo, d] = date.value.split('-').map(Number);
  const local = Date.UTC(y, mo - 1, d, +time[1], +time[2], +(time[3] ?? 0));
  let utc = local - tzOffsetMin(local, tz) * 60000;
  utc = local - tzOffsetMin(utc, tz) * 60000; // second pass settles DST edges
  return ok(new Date(utc).toISOString());
}

export function parseCurrency(raw: string): Parsed<'EUR' | 'HUF'> {
  const v = stripAccents(raw.trim()).toLowerCase();
  if (['eur', '€', 'euro'].includes(v)) return ok('EUR');
  if (['huf', 'ft', 'forint', 'ft.'].includes(v)) return ok('HUF');
  return bad(`ismeretlen deviza: "${raw}"`);
}

export function parseBool(raw: string): Parsed<boolean> {
  const v = stripAccents(raw.trim()).toLowerCase();
  if (['igen', 'i', 'ja', 'yes', 'y', 'x', '1', 'true', 'alairt', 'signed'].includes(v)) return ok(true);
  if (['nem', 'n', 'nein', 'no', '0', 'false', '', '-'].includes(v)) return ok(false);
  return bad(`nem igen/nem érték: "${raw}"`);
}

export function parseEnum(raw: string, map: Record<string, string>): Parsed<string> {
  const v = normHeader(raw);
  for (const [k, target] of Object.entries(map)) if (normHeader(k) === v) return ok(target);
  return bad(`ismeretlen érték: "${raw}"`);
}

/** Identifiers: trimmed, inner whitespace collapsed, upper-cased codes kept as is. */
export function parseId(raw: string): Parsed<string> {
  const v = raw.trim().replace(/\s+/g, ' ');
  return v ? ok(v) : bad('üres azonosító');
}
