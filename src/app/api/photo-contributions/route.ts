/**
 * GET /api/photo-contributions (staff only)
 * Photo contributions waiting for review, oldest first, with the pin they
 * are for (its current photos and count) and who sent them.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { listPendingContributions } from '@/lib/photo-contributions';

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return NextResponse.json(await listPendingContributions());
  } catch (error) {
    logError('Error listing photo contributions', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
