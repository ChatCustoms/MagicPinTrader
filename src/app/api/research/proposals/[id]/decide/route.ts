// POST /api/research/proposals/[id]/decide (admins only)
//   { action: 'ACCEPT' | 'REJECT' | 'DEFER' | 'NEEDS_RESEARCH', notes?, deferUntil? }
// Accepting writes the one field to the pin, unless the pin changed since
// the proposal was made (409; the proposal is then marked stale).

import { NextRequest, NextResponse } from 'next/server';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { requireResearchAdmin, researchErrorResponse } from '@/lib/research-admin';
import { decideProposal, decisionSchema } from '@/lib/research/review';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { admin, refused } = await requireResearchAdmin();
    if (refused) return refused;
    const limited = await rateLimit('research-decide-admin', admin.id, 600, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
    const { id } = await params;
    const parsed = decisionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Validation failed' }, { status: 400 });
    }
    const result = await decideProposal(admin.id, id, parsed.data);
    if (!result.ok) {
      return NextResponse.json({ error: result.error, ...(result.proposalStatus && { status: result.proposalStatus }) }, { status: result.status });
    }
    return NextResponse.json({ id, status: result.status });
  } catch (error) {
    const handled = researchErrorResponse(error);
    if (handled) return handled;
    logError('Deciding a research proposal failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
