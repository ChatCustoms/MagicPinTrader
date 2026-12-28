// Research proposals (admins only)
// - GET  ?status&field&confidence&pinId&cursor&limit  the review queue
// - POST { pinId, field, value, confidence, citation }  an admin-entered
//   proposal backed by a citation (stored as text, never fetched)

import { NextRequest, NextResponse } from 'next/server';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { requireResearchAdmin, researchErrorResponse } from '@/lib/research-admin';
import { listProposals, proposalListSchema } from '@/lib/research/queries';
import { createManualProposal, manualProposalSchema } from '@/lib/research/review';

export async function GET(req: NextRequest) {
  try {
    const { refused } = await requireResearchAdmin();
    if (refused) return refused;
    const parsed = proposalListSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid filters' }, { status: 400 });
    }
    return NextResponse.json(await listProposals(parsed.data));
  } catch (error) {
    logError('Listing research proposals failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { admin, refused } = await requireResearchAdmin();
    if (refused) return refused;
    const limited = await rateLimit('research-propose-admin', admin.id, 60, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);
    const parsed = manualProposalSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Validation failed' }, { status: 400 });
    }
    const proposal = await createManualProposal(admin.id, parsed.data);
    return NextResponse.json(proposal, { status: 201 });
  } catch (error) {
    const handled = researchErrorResponse(error);
    if (handled) return handled;
    logError('Creating a research proposal failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
