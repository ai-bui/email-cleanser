import type { NextRequest } from 'next/server';
import { getMessage } from '@/lib/gmail';
import { withGmail } from '@/server/api';

export const GET = (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => withGmail(async (t) => getMessage(t, (await params).id));
