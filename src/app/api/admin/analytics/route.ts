/**
 * GET /api/admin/analytics?range=7d|30d|90d|all  (ADMIN only)
 * Acquisition sources and the sign-up funnel for accounts registered in the
 * range, as counts only: no names, emails or per-user rows.
 * See src/lib/acquisition-analytics.ts and docs/acquisition-analytics.md.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { buildReport, parseRange } from '@/lib/acquisition-analytics';

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const range = parseRange(req.nextUrl.searchParams.get('range') ?? '30d');
    if (!range) {
      return NextResponse.json({ error: 'range must be 7d, 30d, 90d or all' }, { status: 400 });
    }
    const report = await buildReport(range);
    return NextResponse.json(report, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    logError('[ANALYTICS] Report failed', error);
    return NextResponse.json({ error: 'Could not build the report' }, { status: 500 });
  }
}
