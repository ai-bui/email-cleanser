import { NextResponse } from 'next/server';
import { getSession } from '@/server/session';

export async function GET() {
  const s = await getSession();
  return NextResponse.json({ email: s.access && s.scope?.includes('gmail.modify') ? (s.email ?? null) : null });
}
