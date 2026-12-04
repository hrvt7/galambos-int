import { NextResponse } from 'next/server';
import { COOKIE, expectedToken, passwordMatches } from '../../../lib/auth';

export async function POST(req: Request) {
  const form = await req.formData();
  const pw = String(form.get('password') ?? '');
  const nextRaw = String(form.get('next') ?? '/');
  const next = /^\/[a-z0-9/_-]*$/i.test(nextRaw) && !nextRaw.startsWith('//') ? nextRaw : '/'; // internal paths only
  if (!passwordMatches(pw)) return NextResponse.redirect(new URL(`/login?hiba=1&next=${encodeURIComponent(next)}`, req.url), 303);
  const res = NextResponse.redirect(new URL(next, req.url), 303);
  res.cookies.set(COOKIE, expectedToken()!, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 14 });
  return res;
}
