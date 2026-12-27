/**
 * POST /api/pins/[id]/resubmit - send a rejected pin back for review
 *
 * For the pin's contributor (or staff). REJECTED -> PENDING, nothing else:
 * the pin keeps its id, photos, sets and collection items, and goes back
 * into the normal moderation queue; it is not approved. The moderator's
 * note stays on the pin so the next moderator sees what was asked for (the
 * next decision replaces it). See src/lib/pin-feedback.ts.
 *
 * 404: missing, or a pin the caller can't see. 403: someone else's pin.
 * 409: not rejected (already pending or approved), or merged.
 * 429: rejected less than RESUBMIT_COOLDOWN_HOURS ago (contributors only),
 *      with Retry-After and resubmitAfter saying when it can be sent.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { canSeePin } from '@/lib/pin-access';
import { RESUBMIT_COOLDOWN_HOURS, mayResubmit, resubmitAvailableAt, resubmitBlocked } from '@/lib/pin-feedback';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const limited = await rateLimit('resubmit-pin-user', session.user.id, 30, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const { id } = await params;
    const pin = await prisma.pin.findUnique({
      where: { id },
      select: { status: true, createdById: true, duplicateOfId: true, moderatedAt: true },
    });
    // Pins the caller can't see get the same 404 as missing ones
    if (!pin || !canSeePin(pin, session.user)) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    if (!mayResubmit(pin, session.user)) {
      return NextResponse.json({ error: 'Only the person who submitted this pin can resubmit it' }, { status: 403 });
    }
    const blocked = resubmitBlocked(pin);
    if (blocked) {
      return NextResponse.json({ error: blocked, status: pin.status }, { status: 409 });
    }
    const availableAt = resubmitAvailableAt(pin, session.user);
    if (availableAt) {
      const waitSeconds = Math.ceil((availableAt.getTime() - Date.now()) / 1000);
      return NextResponse.json(
        {
          error: `You can resubmit this pin ${RESUBMIT_COOLDOWN_HOURS} hours after it was rejected. Use the time to fix what the moderator asked for.`,
          resubmitAfter: availableAt.toISOString(),
        },
        { status: 429, headers: { 'Retry-After': String(Math.max(1, waitSeconds)) } }
      );
    }

    // Only if it is still rejected and unmerged, by the same decision that
    // was checked above: a second tap, another tab or a moderator acting at
    // the same moment (a new rejection restarts the wait) changes nothing
    const { count } = await prisma.pin.updateMany({
      where: { id, status: 'REJECTED', duplicateOfId: null, moderatedAt: pin.moderatedAt },
      data: { status: 'PENDING' },
    });
    if (count === 0) {
      return NextResponse.json({ error: 'This pin was changed just now. Reload the page.' }, { status: 409 });
    }

    return NextResponse.json({ status: 'PENDING', message: 'Sent back for review. A moderator will look at it again.' });
  } catch (error) {
    logError('Error resubmitting pin', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
