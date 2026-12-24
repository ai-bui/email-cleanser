import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { MAX_SENDERS, fromNumbers, groupingPrompt, type Sender } from '@/lib/group';
import { accessToken } from '@/server/session';

export const maxDuration = 60;

// Haiku is the cheapest model, and sorting well-known companies into a few groups is easy work for it: about half a
// cent for a 5,000-email scan. Low effort keeps it quick, since there is little to reason through.
const MODEL = 'claude-haiku-5-5';

const Answer = z.object({
  categories: z.array(z.object({ name: z.string(), senders: z.array(z.number().int()) })),
});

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
    const client = new Anthropic();
    const res = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: 'low', format: zodOutputFormat(Answer) },
      messages: [{ role: 'user', content: groupingPrompt(senders) }],
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`No grouping (${res.stop_reason})`);
    return NextResponse.json({ groups: fromNumbers(senders, res.parsed_output.categories) });
  } catch (e) {
    // The page keeps its sender-by-sender suggestions when this fails, so a short message is all it needs.
    console.error(e);
    return NextResponse.json({ error: 'Could not group senders.' }, { status: 502 });
  }
}
