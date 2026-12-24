import { PARENT, getLabel, listLabels } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// Our own labels also come with how many emails each holds.
export const GET = () =>
  withGmail(async (t) => {
    const labels = await listLabels(t);
    const counted = await Promise.all(
      labels.map(async (l) => (l.name.startsWith(`${PARENT}/`) ? { ...l, count: (await getLabel(t, l.id)).messagesTotal ?? 0 } : l)),
    );
    return { labels: counted };
  });
