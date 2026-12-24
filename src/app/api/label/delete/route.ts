import { NextResponse, type NextRequest } from 'next/server';
import { deleteOurLabel } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// Deletes one of this app's labels from Gmail. The wrapper refuses any label that isn't ours.
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null);
  if (typeof b?.id !== 'string' || !/^Label_\d+$/.test(b.id)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  return withGmail(async (t) => {
    await deleteOurLabel(t, b.id);
    return { ok: true };
  });
}
