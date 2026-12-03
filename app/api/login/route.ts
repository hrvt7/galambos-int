import { NextResponse } from 'next/server';
import { COOKIE, expectedToken, passwordMatches } from '../../../lib/auth';

export async function POST(req: Request) {
  const form = await req.formData();
  const pw = String(form.get('password') ?? '');
  if (!passwordMatches(pw)) return NextResponse.redirect(new URL('/login?hiba=1', req.url), 303);
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  res.cookies.set(COOKIE, expectedToken()!, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 14 });
  return res;
}
