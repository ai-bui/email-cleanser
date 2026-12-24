import { NextResponse } from 'next/server';
import { GmailError } from '@/lib/gmail';
import { accessToken } from './session';

/** Runs a Gmail call for the signed-in person, turning sign-out and Gmail errors into plain JSON responses. */
export async function withGmail<T>(run: (token: string) => Promise<T>) {
  const token = await accessToken();
  if (!token) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
  try {
    return NextResponse.json(await run(token));
  } catch (e) {
    if (e instanceof GmailError && e.status === 401) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
    if (e instanceof GmailError && e.status === 429) return NextResponse.json({ error: 'Gmail is busy. Wait a minute, then try again.' }, { status: 429 });
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Something went wrong' }, { status: 502 });
  }
}
