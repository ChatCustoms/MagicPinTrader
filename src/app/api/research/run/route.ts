// POST /api/research/run (admins only): runs ONE research step now, the
// same way the daily run does (same leases, so it never overlaps a running
// cron: then it answers 409). Rate-limited.

import { NextResponse } from 'next/server';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { requireResearchAdmin } from '@/lib/research-admin';
import { runResearch } from '@/lib/research/runner';
import { STEP_LIMIT_MS } from '@/lib/research/tasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST() {
  try {
    const { admin, refused } = await requireResearchAdmin();
    if (refused) return refused;
    const limited = await rateLimit('research-run-admin', admin.id, 20, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
    const summary = await runResearch({ trigger: 'MANUAL', maxSteps: 1, budgetMs: STEP_LIMIT_MS, reserveMs: 0 });
    if (summary.stoppedBecause === 'BUSY') {
      return NextResponse.json({ error: 'Research is already running. Try again in a few minutes.', ...summary }, { status: 409 });
    }
    return NextResponse.json(summary);
  } catch (error) {
    logError('Manual research step failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
