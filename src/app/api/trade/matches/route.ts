// GET /api/trade/matches - trade matches for the signed-in user.
// What is returned, and who can appear, is described in src/lib/trade-matches.ts.

import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { findTradeMatches } from '@/lib/trade-matches';

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(await findTradeMatches(session.user.id));
  } catch (error) {
    logError('Error fetching trade matches', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
