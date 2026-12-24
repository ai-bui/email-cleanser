import { cookies } from 'next/headers';
import { getIronSession } from 'iron-session';
import { FILTER_SCOPE, env, refreshAccess } from '@/lib/google';

export type SessionData = { state?: string; email?: string; access?: string; refresh?: string; expiresAt?: number; scope?: string };

export async function getSession() {
  return getIronSession<SessionData>(await cookies(), {
    password: env('SESSION_SECRET'),
    cookieName: 'email_cleanser',
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 24 * 30 },
  });
}

/** A working Google access token for the signed-in person, refreshed when it's about to expire. Null if signed out. */
export async function accessToken(): Promise<string | null> {
  const s = await getSession();
  // Logins from before labeling only had read access, so those start over and approve the new permission.
  if (!s.access || !s.refresh || !s.scope?.includes('gmail.modify')) return null;
  if ((s.expiresAt ?? 0) - 60_000 < Date.now()) {
    try {
      const t = await refreshAccess(s.refresh);
      s.access = t.access_token;
      s.expiresAt = Date.now() + t.expires_in * 1000;
      await s.save();
    } catch {
      s.destroy(); // Google no longer honors the login (the weekly expiry in testing mode), so start over
      return null;
    }
  }
  return s.access;
}

/** Whether this login allowed Gmail filters. Logins from before filters, or ones that unticked it, didn't. */
export const canFilter = async () => !!(await getSession()).scope?.split(' ').includes(FILTER_SCOPE);
