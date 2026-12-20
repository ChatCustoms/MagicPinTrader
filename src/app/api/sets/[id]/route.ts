/**
 * ONE SET
 * - GET   /api/sets/[id]  the set, its pins in order, and what the viewer may do
 * - PATCH /api/sets/[id]  replace the set's details and pins (same body as POST
 *   /api/sets). Contributors may change their set while it is pending or
 *   needs revision; a change to one that needs revision sends it back for
 *   review. Staff may change any set that isn't archived.
 * Sets the viewer may not see get the same 404 as missing ones.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { setSubmissionSchema } from '@/lib/validations';
import { visiblePinsWhere } from '@/lib/pin-access';
import { canEditSet, canSeeModeration, canSeeSet } from '@/lib/set-access';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { describe, recordChange, snapshotOf } from '@/lib/set-history';
import { logError } from '@/lib/log';
import {
  SetSubmissionError, approvedNameTaken, checkPins, isUniqueViolation, pinLinks, setFields,
} from '@/lib/set-submission';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;

    const set = await prisma.set.findUnique({
      where: { id },
      include: {
        createdBy: { select: { name: true } },
        pins: {
          where: { pin: visiblePinsWhere(session.user) },
          orderBy: [{ position: 'asc' }, { pin: { title: 'asc' } }],
          select: {
            pin: {
              select: {
                id: true,
                title: true,
                status: true,
                photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true, alt: true } },
              },
            },
          },
        },
      },
    });
    if (!set || !canSeeSet(set, session.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }

    const { pins, createdBy, moderationNotes, moderatedById, moderatedAt, ...fields } = set;
    return NextResponse.json({
      ...fields,
      contributor: createdBy?.name ?? null,
      ...(canSeeModeration(set, session.user) && { moderationNotes, moderatedById, moderatedAt }),
      pins: pins.map((p) => p.pin),
      canEdit: canEditSet(set, session.user),
      isMine: set.createdById === session.user.id,
      inMySets: (await prisma.userSet.count({ where: { userId: session.user.id, setId: id } })) > 0,
      // The viewer's latest suggested fix to this set, if any
      myCorrection: await prisma.setCorrection.findFirst({
        where: { setId: id, createdById: session.user.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, createdAt: true, reviewedAt: true, reviewNotes: true },
      }),
    });
  } catch (error) {
    logError('Error fetching set', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;

    const set = await prisma.set.findUnique({ where: { id }, select: { id: true, status: true, createdById: true } });
    if (!set || !canSeeSet(set, session.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }
    if (!canEditSet(set, session.user)) {
      return NextResponse.json(
        { error: set.status === 'APPROVED' ? 'This set is published, so only moderators can change it.' : 'This set can no longer be changed' },
        { status: 403 }
      );
    }

    const validated = setSubmissionSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const data = validated.data;

    const limited = await rateLimit('set-edit-user', session.user.id, 120, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    if (await approvedNameTaken(data.name, id)) {
      return NextResponse.json({ error: 'There is already a set with this name' }, { status: 409 });
    }
    await checkPins(data.pinIds, session.user, set.createdById);

    // The contributor answering a revision request sends it back for review
    const resubmit = set.status === 'NEEDS_REVISION' && set.createdById === session.user.id;

    const before = (await snapshotOf(id))!;
    const details = await describe(before, { ...setFields(data), pinIds: data.pinIds });

    const updated = await prisma.$transaction(async (tx) => {
      if (details.length > 0) await recordChange(tx, { setId: id, actorId: session.user.id, kind: 'EDITED', details });
      await tx.pinOnSet.deleteMany({ where: { setId: id } });
      return tx.set.update({
        where: { id },
        data: {
          ...setFields(data),
          ...(resubmit && { status: 'PENDING' as const }),
          pins: { create: pinLinks(data.pinIds) },
        },
        select: { id: true, status: true },
      });
    });
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: 'There is already a set with this name' }, { status: 409 });
    }
    logError('Error updating set', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
