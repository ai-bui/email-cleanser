import type { NextRequest } from 'next/server';
import { summaries } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// Small batches keep us under Gmail's per-second limit.
export const GET = (req: NextRequest) =>
  withGmail(async (t) => {
    const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter((id) => /^[\w-]+$/.test(id)).slice(0, 25);
    return { messages: await summaries(t, ids) };
  });
