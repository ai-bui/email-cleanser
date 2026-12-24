// Google sign-in. gmail.modify can read mail and change labels, but it cannot permanently delete anything; that needs
// the full-access scope, which this app never asks for. gmail.settings.basic lets it make filters that label new mail;
// it's optional, so someone who unticks it can still sign in and do everything else.
export const FILTER_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic';
export const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.modify', FILTER_SCOPE];

export const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name}. See .env.example.`);
  return v;
};

export function authUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: env('GOOGLE_CLIENT_ID'),
    redirect_uri: env('GOOGLE_REDIRECT_URI'),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline', // gives a refresh token, so the app stays signed in past an hour
    prompt: 'select_account consent', // always ask which Google account, since people here have more than one
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export type Tokens = { access_token: string; refresh_token?: string; expires_in: number; scope?: string };

async function tokenRequest(body: Record<string, string>): Promise<Tokens> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), ...body }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
  return (await res.json()) as Tokens;
}

export const exchangeCode = (code: string) => tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: env('GOOGLE_REDIRECT_URI') });
export const refreshAccess = (refresh_token: string) => tokenRequest({ refresh_token, grant_type: 'refresh_token' });

export async function emailOf(accessToken: string): Promise<string> {
  const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error('Could not read the account email');
  return ((await res.json()) as { email: string }).email;
}
