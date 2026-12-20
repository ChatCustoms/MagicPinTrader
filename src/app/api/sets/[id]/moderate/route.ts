/**
 * POST /api/sets/[id]/moderate  { action, notes? }  (staff only)
 * - APPROVE         pending, needs-revision or rejected -> approved
 * - REJECT          pending or needs-revision -> rejected
 * - NEEDS_REVISION  pending or rejected -> needs revision (notes required:
 *                   the contributor sees them and can edit and resubmit)
 * - ARCHIVE         any set -> archived (hidden from everyone, kept as a record)
 * - RESTORE         archived -> approved
 * Approving needs at least one pin and a name no other approved set has.
 * The change only applies if the set is still in a state the action accepts,
 * so two moderators acting at once can't overwrite each other.
 */
import { NextRequest, NextResponse } from 'next/server';
import type { SetChangeKind, SetStatus } from '@prisma/client';
import { recordChange } from '@/lib/set-history';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaff } from '@/lib/pin-access';
import { setModerationSchema, SET_MODERATION_ACTIONS } from '@/lib/validations';
import { approvedNameTaken, isUniqueViolation } from '@/lib/set-submission';
import { logError } from '@/lib/log';

type Action = (typeof SET_MODERATION_ACTIONS)[number];

const MOVES: Record<Action, { from: SetStatus[]; to: SetStatus }> = {
  APPROVE: { from: ['PENDING', 'NEEDS_REVISION', 'REJECTED'], to: 'APPROVED' },
  REJECT: { from: ['PENDING', 'NEEDS_REVISION'], to: 'REJECTED' },
  NEEDS_REVISION: { from: ['PENDING', 'REJECTED'], to: 'NEEDS_REVISION' },
  ARCHIVE: { from: ['PENDING', 'NEEDS_REVISION', 'REJECTED', 'APPROVED'], to: 'ARCHIVED' },
  RESTORE: { from: ['ARCHIVED'], to: 'APPROVED' },
};

const HISTORY_KIND = {
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  NEEDS_REVISION: 'NEEDS_REVISION',
  ARCHIVE: 'ARCHIVED',
  RESTORE: 'RESTORED',
} as const satisfies Record<Action, SetChangeKind>;

const TAKEN = 'Another published set already has this name. Rename this one (Edit set) or archive the other first.';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }
    const { id } = await context.params;

    const validated = setModerationSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const { action, notes } = validated.data;
    const move = MOVES[action];

    const set = await prisma.set.findUnique({
      where: { id },
      select: { name: true, status: true, _count: { select: { pins: true } } },
    });
    if (!set) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }
    if (!move.from.includes(set.status)) {
      return NextResponse.json({ error: `A set that is ${set.status.toLowerCase().replace('_', ' ')} can't be changed that way` }, { status: 409 });
    }
    if (move.to === 'APPROVED') {
      if (set._count.pins === 0) {
        return NextResponse.json({ error: 'Add at least one pin before publishing this set' }, { status: 400 });
      }
      if (await approvedNameTaken(set.name, id)) {
        return NextResponse.json({ error: TAKEN }, { status: 409 });
      }
    }

    const count = await prisma.$transaction(async (tx) => {
      const { count } = await tx.set.updateMany({
        where: { id, status: { in: move.from } },
        data: {
          status: move.to,
          moderatedById: session.user.id,
          moderatedAt: new Date(),
          moderationNotes: notes || null,
        },
      });
      // Notes stay out of the history: they're for the contributor only
      if (count > 0) await recordChange(tx, { setId: id, actorId: session.user.id, kind: HISTORY_KIND[action] });
      return count;
    });
    if (count === 0) {
      return NextResponse.json({ error: 'Someone else changed this set just now. Reload and try again.' }, { status: 409 });
    }
    return NextResponse.json({ id, status: move.to });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: TAKEN }, { status: 409 });
    }
    logError('Error moderating set', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
