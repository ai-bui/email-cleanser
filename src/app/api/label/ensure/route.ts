import { NextResponse, type NextRequest } from 'next/server';
import { ensureLabels } from '@/lib/gmail';
import { withGmail } from '@/server/api';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const names: unknown = body?.names;
  if (!Array.isArray(names) || names.length > 60 || !names.every((n) => typeof n === 'string')) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  return withGmail(async (t) => ({ ids: await ensureLabels(t, names as string[]) }));
}
