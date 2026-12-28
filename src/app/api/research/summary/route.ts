// GET /api/research/summary (admins only): the catalog's gaps, the research
// tasks and the last runs

import { NextResponse } from 'next/server';
import { logError } from '@/lib/log';
import { requireResearchAdmin } from '@/lib/research-admin';
import { researchSummary } from '@/lib/research/queries';

export async function GET() {
  try {
    const { refused } = await requireResearchAdmin();
    if (refused) return refused;
    return NextResponse.json(await researchSummary());
  } catch (error) {
    logError('Research summary failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
