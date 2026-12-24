import { NextResponse, type NextRequest } from 'next/server';
import { modifyLabels } from '@/lib/gmail';
import { withGmail } from '@/server/api';

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

// The wrapper does the real checking (labels people made only, 1,000 emails at most); this just shapes the request.
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null);
  if (!b || !strings(b.ids) || !strings(b.add ?? []) || !strings(b.remove ?? [])) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  return withGmail(async (t) => {
    await modifyLabels(t, b.ids, b.add ?? [], b.remove ?? []);
    return { ok: true };
  });
}
