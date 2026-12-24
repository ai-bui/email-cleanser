import { NextResponse, type NextRequest } from 'next/server';
import { emailOf, exchangeCode } from '@/lib/google';
import { getSession } from '@/server/session';

export async function GET(req: NextRequest) {
  const s = await getSession();
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const home = new URL('/', req.nextUrl.origin);
  // The state check stops someone else's sign-in from being pushed onto this browser.
  if (!code || !state || state !== s.state) return NextResponse.redirect(new URL('/?error=signin', home));
  try {
    const t = await exchangeCode(code);
    if (!t.refresh_token) return NextResponse.redirect(new URL('/?error=signin', home));
    // Google lets people untick individual permissions on its consent screen, and without this one nothing works.
    if (!t.scope?.includes('gmail.modify')) return NextResponse.redirect(new URL('/?error=scope', home));
    s.email = await emailOf(t.access_token);
    s.access = t.access_token;
    s.refresh = t.refresh_token;
    s.scope = t.scope;
    s.expiresAt = Date.now() + t.expires_in * 1000;
    s.state = undefined;
    await s.save();
  } catch {
    return NextResponse.redirect(new URL('/?error=signin', home));
  }
  return NextResponse.redirect(home);
}
