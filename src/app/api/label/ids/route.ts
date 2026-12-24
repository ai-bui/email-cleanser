import type { NextRequest } from 'next/server';
import { listIdPage } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// One page of ids for a search. The page keeps asking until `next` is empty, so each request stays short.
export const GET = (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  return withGmail((t) => listIdPage(t, { q: p.get('q') ?? undefined, labelId: p.get('label') ?? undefined, pageToken: p.get('page') ?? undefined }));
};
