import type { NextRequest } from 'next/server';
import { summariesSettled } from '@/lib/gmail';
import { withGmail } from '@/server/api';

// One batch of a scan. What Gmail turned away comes back as `missed` for the page to ask for again, rather than failing
// the whole batch.
//
// For now each batch also reports how Gmail treated it (`stats`), shown under the scan's progress, so a slow scan can be
// traced to its cause. Take this out once scans are quick.
export const GET = (req: NextRequest) =>
  withGmail(async (t) => {
    const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter((id) => /^[\w-]+$/.test(id)).slice(0, 50);
    const began = Date.now();
    const stats = { ms: 0, calls: 0, turnedAway: 0, slowestMs: 0, reason: '' };
    const counted: typeof fetch = async (url, init) => {
      const t0 = Date.now();
      const res = await fetch(url, init);
      stats.calls++;
      stats.slowestMs = Math.max(stats.slowestMs, Date.now() - t0);
      if (res.status === 429 || res.status === 403) {
        stats.turnedAway++;
        if (!stats.reason) {
          const j = await res.clone().json().catch(() => null);
          const e = j?.error;
          stats.reason = `${res.status} ${e?.errors?.[0]?.reason ?? ''} ${String(e?.message ?? '').slice(0, 90)}${res.headers.get('retry-after') ? ` (retry after ${res.headers.get('retry-after')})` : ''}`.trim();
        }
      }
      return res;
    };
    const out = await summariesSettled(t, ids, counted, 70); // about 14 emails a second, evenly
    stats.ms = Date.now() - began;
    console.log('scan batch', ids.length, JSON.stringify(stats));
    return { ...out, stats };
  });
