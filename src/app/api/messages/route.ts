import type { NextRequest } from 'next/server';
import { listMessages } from '@/lib/gmail';
import { withGmail } from '@/server/api';

export const GET = (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  return withGmail((t) => listMessages(t, { q: p.get('q') ?? undefined, labelId: p.get('label') ?? undefined, pageToken: p.get('page') ?? undefined, max: Math.min(25, Math.max(1, Number(p.get('max')) || 25)) }));
};
