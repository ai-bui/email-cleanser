import { NextResponse, type NextRequest } from 'next/server';
import { MAX_PATTERNS, MAX_SENDERS, type Pattern, type Sender } from '@/lib/group';
import { groupSenders } from '@/server/groupSenders';
import { accessToken } from '@/server/session';

export const maxDuration = 60;

const isSender = (s: unknown): s is Sender =>
  !!s && typeof s === 'object' &&
  typeof (s as Sender).domain === 'string' && /^[a-z0-9.-]{3,100}$/i.test((s as Sender).domain) &&
  typeof (s as Sender).name === 'string' && (s as Sender).name.length <= 80 &&
  Number.isInteger((s as Sender).count) && (s as Sender).count > 0;

// Patterns are lowercase words with # for numbers, as the scan makes them; anything else is turned away.
const isPattern = (p: unknown): p is Pattern =>
  !!p && typeof p === 'object' &&
  typeof (p as Pattern).text === 'string' && (p as Pattern).text.length <= 80 && !/[@<>{}]/.test((p as Pattern).text) &&
  typeof (p as Pattern).domain === 'string' && /^[a-z0-9.-]{3,100}$/i.test((p as Pattern).domain) &&
  Number.isInteger((p as Pattern).count) && (p as Pattern).count > 0;

/** Groups the senders of a scan. Only signed-in people can use it, so nobody else can spend the Claude key. */
export async function POST(req: NextRequest) {
  if (!(await accessToken())) return NextResponse.json({ error: 'signed-out' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const senders: unknown = body?.senders;
  const patterns: unknown = body?.patterns ?? [];
  if (!Array.isArray(senders) || !senders.length || senders.length > MAX_SENDERS || !senders.every(isSender)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  if (!Array.isArray(patterns) || patterns.length > MAX_PATTERNS || !patterns.every(isPattern)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  try {
    return NextResponse.json(await groupSenders(senders, patterns));
  } catch (e) {
    // The page keeps its sender-by-sender suggestions when this fails, so a short message is all it needs.
    console.error(e);
    return NextResponse.json({ error: 'Could not group senders.' }, { status: 502 });
  }
}
