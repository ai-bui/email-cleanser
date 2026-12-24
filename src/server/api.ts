import { NextResponse } from 'next/server';
import { GmailError, UnsafeRequest } from '@/lib/gmail';
import { accessToken } from './session';

// Gmail's own errors are raw JSON, so the screen gets a plain sentence instead and the details go to the server log.
const PLAIN: Record<number, string> = {
  400: 'Gmail could not do that. Check the search, then try again.',
  403: 'Gmail refused. Sign out, sign back in, then try again.',
  404: 'Gmail could not find that email. It may have been deleted.',
};

/** Runs a Gmail call for the signed-in person, turning sign-out and Gmail errors into plain JSON responses. */
export async function withGmail<T>(run: (token: string) => Promise<T>) {
  const token = await accessToken();
  if (!token) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
  try {
    return NextResponse.json(await run(token));
  } catch (e) {
    if (e instanceof GmailError && e.status === 401) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
    if (e instanceof GmailError && e.status === 429) return NextResponse.json({ error: 'Gmail is busy. Wait a minute, then try again.' }, { status: 429 });
    console.error(e);
    if (e instanceof UnsafeRequest) return NextResponse.json({ error: 'The app refused that request to keep your mail safe.' }, { status: 400 });
    const error = (e instanceof GmailError && PLAIN[e.status]) || 'Gmail had a problem. Try again in a minute.';
    return NextResponse.json({ error }, { status: 502 });
  }
}
