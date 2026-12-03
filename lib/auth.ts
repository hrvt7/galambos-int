import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

export const COOKIE = 'gk_session';

const token = (pw: string) => createHash('sha256').update(`gongyoleg-kontroll:${pw}`).digest('hex');

export function expectedToken(): string | null {
  const pw = process.env.DEMO_PASSWORD;
  return pw ? token(pw) : null;
}

export function passwordMatches(input: string): boolean {
  const exp = expectedToken();
  if (!exp) return false;
  const a = Buffer.from(token(input));
  const b = Buffer.from(exp);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** True when the request carries a valid session cookie. Without DEMO_PASSWORD the app stays locked. */
export async function isAuthed(): Promise<boolean> {
  const exp = expectedToken();
  if (!exp) return false;
  const c = (await cookies()).get(COOKIE)?.value;
  return !!c && c.length === exp.length && timingSafeEqual(Buffer.from(c), Buffer.from(exp));
}
