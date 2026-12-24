import type { NextRequest } from 'next/server';
import { pickSample } from '@/lib/categorize';
import { getTotal, listIds } from '@/lib/gmail';
import { withGmail } from '@/server/api';

export const maxDuration = 30;

// Picks the emails to look at. The page then fetches them a few at a time, so no single request runs long.
export const GET = (req: NextRequest) =>
  withGmail(async (t) => {
    const size = Math.min(1500, Math.max(50, Number(req.nextUrl.searchParams.get('size')) || 500));
    const [{ ids, more }, total] = await Promise.all([listIds(t, 10), getTotal(t)]);
    return { ids: pickSample(ids, size), total, listed: ids.length, partial: more };
  });
