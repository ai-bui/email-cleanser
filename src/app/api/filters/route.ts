import { NextResponse, type NextRequest } from 'next/server';
import { createOurFilter, listOurFilters, removeOurFilter } from '@/lib/gmail';
import { withGmail } from '@/server/api';
import { canFilter } from '@/server/session';

// Without the filter permission, say so plainly, so the Apply tab can explain how to turn it on.
const NEEDS = 'needs-permission';
const needs = () => NextResponse.json({ error: NEEDS }, { status: 403 });

/** The filters this app made. Filters you made yourself in Gmail are never listed. */
export async function GET() {
  if (!(await canFilter())) return needs();
  return withGmail(async (t) => ({ filters: await listOurFilters(t) }));
}

/** `{ add: { labelId, q } }` makes a filter; `{ remove: id }` takes one away. Both only ever touch our own. */
export async function POST(req: NextRequest) {
  if (!(await canFilter())) return needs();
  const b = await req.json().catch(() => null);
  const add = b?.add;
  if (add && typeof add.labelId === 'string' && typeof add.q === 'string' && add.q.length <= 1500) {
    return withGmail(async (t) => ({ filter: await createOurFilter(t, add.labelId, add.q) }));
  }
  if (typeof b?.remove === 'string' && /^[\w-]+$/.test(b.remove)) {
    return withGmail(async (t) => {
      await removeOurFilter(t, b.remove);
      return { ok: true };
    });
  }
  return NextResponse.json({ error: 'Bad request' }, { status: 400 });
}
