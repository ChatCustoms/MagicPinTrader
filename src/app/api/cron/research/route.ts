// GET /api/cron/research - the daily research run (Vercel Cron, 11:00 UTC,
// see vercel.json). Separate from /api/cron/daily (09:00 UTC: housekeeping
// and trade-match emails), which it never touches: a research failure or
// timeout can't affect those, and Vercel runs each job within its hour, so
// the two never overlap.
//
// A thin adapter: the run itself is src/lib/research/runner.ts. It works
// for about 240 s at most (no new step with under 60 s left), well inside
// the 300 s Hobby limit set below.

import { NextResponse } from 'next/server';
import { isCronRequest } from '@/lib/cron-auth';
import { logError } from '@/lib/log';
import { runResearch } from '@/lib/research/runner';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!isCronRequest(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const summary = await runResearch({ trigger: 'CRON' });
    return NextResponse.json({ ok: summary.stoppedBecause !== 'ERROR', ...summary });
  } catch (error) {
    logError('Research cron failed', error);
    return NextResponse.json({ error: 'Research run failed' }, { status: 500 });
  }
}
