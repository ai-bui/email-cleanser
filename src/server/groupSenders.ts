// The one Claude call: senders in, groups out. The grouping route uses it, and so does `npm run check-grouping`, so a
// key can be tried on this machine with exactly what the server sends.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { fromNumbers, groupingPrompt, type Grouping, type Sender } from '../lib/group.ts';

// Haiku is the cheapest model, and sorting well-known companies into a few groups is easy work for it: about half a
// cent for a 5,000-email scan. Low effort keeps it quick, since there is little to reason through.
export const MODEL = 'claude-haiku-5-5';

const Answer = z.object({
  categories: z.array(z.object({ name: z.string(), senders: z.array(z.number().int()) })),
});

export async function groupSenders(senders: Sender[]): Promise<Grouping> {
  const client = new Anthropic();
  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low', format: zodOutputFormat(Answer) },
    messages: [{ role: 'user', content: groupingPrompt(senders) }],
  });
  if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`No grouping (${res.stop_reason})`);
  return fromNumbers(senders, res.parsed_output.categories);
}
