/**
 * POST /api/photo-contributions/[id]/review (staff only)
 * Body: { action: 'APPROVE' | 'REJECT', reason?: string }
 *   APPROVE: adds the photo to the pin's gallery as an ordinary Photo
 *            (refused, with the reason, if the pin is full, merged, no
 *            longer approved, or the photo looks like one it already has)
 *   REJECT:  keeps the record with the reason; the file is deleted from
 *            Cloudinary unless something else uses it
 * Returns { status, pinId, photoId? }
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { isLockConflict, TRY_AGAIN } from '@/lib/pin-lock';
import { ContributionError, reviewContribution, reviewSchema } from '@/lib/photo-contributions';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const parsed = reviewSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    const { id } = await context.params;
    const result = await reviewContribution(session.user, id, parsed.data.action, parsed.data.reason);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ContributionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error reviewing a photo contribution', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
