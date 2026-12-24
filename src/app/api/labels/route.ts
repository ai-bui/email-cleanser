import type { NextRequest } from 'next/server';
import { PARENT, getLabel, listLabels } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// Our own labels also come with how many emails each holds. With ?all=1, so do the ones you made yourself, for the
// Apply tab's list of labels you can take off your mail. Counting is a call per label, so it's only done when asked.
export const GET = (req: NextRequest) =>
  withGmail(async (t) => {
    const all = req.nextUrl.searchParams.get('all') === '1';
    const labels = await listLabels(t);
    const counts = (name: string, type: string) => name.startsWith(`${PARENT}/`) || (all && type === 'user' && name !== PARENT);
    const counted = await Promise.all(labels.map(async (l) => (counts(l.name, l.type) ? { ...l, count: (await getLabel(t, l.id)).messagesTotal ?? 0 } : l)));
    return { labels: counted };
  });
