import type { NextRequest } from 'next/server';
import { listIdPages } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// Up to 10 pages of 500 ids for a search. The page keeps asking until `next` is empty, so each request stays short
// while the phone makes far fewer trips than one page at a time.
const PAGES = 10;

export const GET = (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  return withGmail((t) => listIdPages(t, { q: p.get('q') ?? undefined, labelId: p.get('label') ?? undefined, pageToken: p.get('page') ?? undefined }, PAGES));
};
