import type { NextRequest } from 'next/server';
import { summariesSettled } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// One batch of a scan. Gmail turns away a rush of requests even when the minute's total is low, so each starts a little
// after the one before (about 14 emails a second), and what Gmail still refuses comes back as `missed` for the page to
// ask for again, rather than failing the whole batch.
export const GET = (req: NextRequest) =>
  withGmail(async (t) => {
    const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter((id) => /^[\w-]+$/.test(id)).slice(0, 50);
    return summariesSettled(t, ids, fetch, 70);
  });
