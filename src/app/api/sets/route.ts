/**
 * SET SUBMISSIONS
 * - POST /api/sets  { name, year, notes?, category?, coverPinId?, pinIds[] }
 *   Creates a set with its pins in order. A user's set waits for moderation
 *   (PENDING) and only they and staff see it until then; a set created by
 *   staff is approved straight away.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { lockPins, lockedTransaction } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';
import { setSubmissionSchema } from '@/lib/validations';
import { isStaff } from '@/lib/pin-access';
import { recordChange } from '@/lib/set-history';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';
import {
  SetSubmissionError, approvedNameTaken, checkPins, isUniqueViolation, pinLinks, setFields,
} from '@/lib/set-submission';

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const validated = setSubmissionSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const data = validated.data;

    const limited = await rateLimit('set-submit-user', session.user.id, 30, 24 * 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    const taken = await approvedNameTaken(data.name);
    if (taken) {
      return NextResponse.json(
        { error: 'There is already a published set with this name.', existingSetId: taken },
        { status: 409 }
      );
    }
    await checkPins(data.pinIds, session.user);

    const staff = isStaff(session.user);
    // Lock order (src/lib/pin-lock.ts): the pins (and cover) shared, so none
    // can be merged or removed meanwhile, then checked again as they are now
    const set = await lockedTransaction(async (tx) => {
      await lockPins(tx, [...data.pinIds, ...(data.coverPinId ? [data.coverPinId] : [])], 'share');
      await checkPins(data.pinIds, session.user, null, tx);
      const created = await tx.set.create({
        data: {
          ...setFields(data),
          createdById: session.user.id,
          status: staff ? 'APPROVED' : 'PENDING',
          ...(staff && { moderatedById: session.user.id, moderatedAt: new Date() }),
          pins: { create: pinLinks(data.pinIds) },
          followers: { create: { userId: session.user.id } }, // into the contributor's own sets
        },
        select: { id: true, status: true },
      });
      await recordChange(tx, { setId: created.id, actorId: session.user.id, kind: 'SUBMITTED' });
      if (staff) await recordChange(tx, { setId: created.id, actorId: session.user.id, kind: 'APPROVED' });
      return created;
    });
    return NextResponse.json(set, { status: 201 });
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: 'You already submitted a set with this name' }, { status: 409 });
    }
    const conflict = lockErrorResponse(error);
    if (conflict) return conflict;
    logError('Error submitting set', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
