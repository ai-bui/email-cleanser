import { NextResponse } from 'next/server';
import { getSession } from '@/server/session';

export async function POST() {
  (await getSession()).destroy();
  return NextResponse.json({ ok: true });
}
