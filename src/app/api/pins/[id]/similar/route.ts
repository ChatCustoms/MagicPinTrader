/**
 * GET /api/pins/[id]/similar - likely duplicates of a pin (staff only).
 * See src/lib/similar-pins.ts. Returns { similar: SimilarPin[] }.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { similarPins } from '@/lib/similar-pins';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const { id } = await params;
    const similar = await similarPins(id);
    if (!similar) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    return NextResponse.json({ similar });
  } catch (error) {
    logError('Error finding similar pins', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
