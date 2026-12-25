// The one Claude call: senders and subject patterns in, label groups and To Delete help out. The grouping route uses
// it, and so does `npm run check-grouping`, so a key can be tried on this machine with exactly what the server sends.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { fromAnswer, groupingPrompt, type Pattern, type Sender, type Sorted } from '../lib/group.ts';

// Haiku is the cheapest model, and sorting well-known companies and subject lines is easy work for it: about a cent for
// a big scan. Low effort keeps it quick, since there is little to reason through.
export const MODEL = 'claude-haiku-5-5';

const Answer = z.object({
  categories: z.array(z.object({ name: z.string(), senders: z.array(z.number().int()) })),
  keep: z.array(z.number().int()),
  shortLived: z.array(z.object({ name: z.string(), patterns: z.array(z.number().int()) })),
});

export async function groupSenders(senders: Sender[], patterns: Pattern[] = []): Promise<Sorted> {
  const client = new Anthropic();
  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low', format: zodOutputFormat(Answer) },
    messages: [{ role: 'user', content: groupingPrompt(senders, patterns) }],
  });
  if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`No grouping (${res.stop_reason})`);
  return fromAnswer(senders, patterns, res.parsed_output);
}
