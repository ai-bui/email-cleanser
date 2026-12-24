import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authUrl } from '@/lib/google';
import { getSession } from '@/server/session';

export async function GET() {
  const s = await getSession();
  s.state = randomBytes(16).toString('hex');
  await s.save();
  return NextResponse.redirect(authUrl(s.state));
}
