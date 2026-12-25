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
  if (!Array.isArray(body?.senders) || (body.patterns !== undefined && !Array.isArray(body.patterns))) {
    return NextResponse.json({ error: 'Bad request', reason: 'The request was malformed.' }, { status: 400 });
  }
  // An odd sender or subject in real mail is left out rather than failing the whole grouping over it.
  const senders: Sender[] = body.senders.filter(isSender).slice(0, MAX_SENDERS);
  const patterns: Pattern[] = (body.patterns ?? []).filter(isPattern).slice(0, MAX_PATTERNS);
  if (!senders.length) return NextResponse.json({ error: 'Bad request', reason: 'No senders to group.' }, { status: 400 });
  try {
    return NextResponse.json(await groupSenders(senders, patterns));
  } catch (e) {
    // The page keeps its sender-by-sender suggestions when this fails. It also shows the reason, so a missing key or an
    // empty balance can be told from a bad moment without opening the server's log.
    console.error(e);
    const status = (e as { status?: number }).status;
    const reason = `${status ? `${status} ` : ''}${e instanceof Error ? e.message : 'Unknown error'}`.slice(0, 160);
    return NextResponse.json({ error: 'Could not group senders.', reason }, { status: 502 });
  }
}
