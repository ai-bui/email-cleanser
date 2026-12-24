import { NextResponse, type NextRequest } from 'next/server';
import { MAX_SENDERS, type Sender } from '@/lib/group';
import { groupSenders } from '@/server/groupSenders';
import { accessToken } from '@/server/session';

export const maxDuration = 60;

const isSender = (s: unknown): s is Sender =>
  !!s && typeof s === 'object' &&
  typeof (s as Sender).domain === 'string' && /^[a-z0-9.-]{3,100}$/i.test((s as Sender).domain) &&
  typeof (s as Sender).name === 'string' && (s as Sender).name.length <= 80 &&
  Number.isInteger((s as Sender).count) && (s as Sender).count > 0;

/** Groups the senders of a scan. Only signed-in people can use it, so nobody else can spend the Claude key. */
export async function POST(req: NextRequest) {
  if (!(await accessToken())) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const senders: unknown = body?.senders;
  if (!Array.isArray(senders) || !senders.length || senders.length > MAX_SENDERS || !senders.every(isSender)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  try {
    return NextResponse.json({ groups: await groupSenders(senders) });
  } catch (e) {
    // The page keeps its sender-by-sender suggestions when this fails, so a short message is all it needs.
    console.error(e);
    return NextResponse.json({ error: 'Could not group senders.' }, { status: 502 });
  }
}
