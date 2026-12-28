import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { isUnnamedPin } from '@/lib/unnamed-pin';
import { TRY_AGAIN, isLockConflict, lockPins, lockedTransaction } from '@/lib/pin-lock';

const bulkModerateSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  pins: z
    .array(
      z.object({
        pinId: z.string().min(1),
        title: z.string().trim().min(1).max(200).optional(), // name for an unnamed pin
        notes: z.string().optional(),
      })
    )
    .min(1)
    .max(100),
});

// POST /api/pins/moderate/bulk - Approve or reject many pending pins (staff only)
//
// Only pins still waiting are changed. Returns what happened to each one:
// `done`, `unnamed` (can't be approved without a name) and `notPending`
// (already handled by someone else, merged or deleted).
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }

    const validated = bulkModerateSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const { action } = validated.data;

    // A pin listed twice counts once
    const requested = new Map(validated.data.pins.map((p) => [p.pinId, p]));

    const decision = {
      status: action === 'APPROVE' ? ('APPROVED' as const) : ('REJECTED' as const),
      moderatedById: session.user.id,
      moderatedAt: new Date(),
    };

    // Every requested pin is locked first, in ascending id order (the lock
    // order in pin-lock.ts), then sorted from the locked rows: a merge or
    // another moderator acting at the same moment waits or is waited for,
    // and can't deadlock with this request.
    const { done, unnamed } = await lockedTransaction(async (tx) => {
      const locked = await lockPins(tx, [...requested.keys()], 'update');
      const waitingIds = locked.filter((p) => p.status === 'PENDING' && !p.duplicateOfId).map((p) => p.id);
      const waiting = await tx.pin.findMany({ where: { id: { in: waitingIds } }, select: { id: true, title: true } });

      const unnamed: string[] = [];
      const plain: string[] = []; // same change for all: one query
      const custom: { id: string; title?: string; notes?: string }[] = [];
      for (const pin of waiting) {
        const { title, notes } = requested.get(pin.id)!;
        if (action === 'APPROVE' && isUnnamedPin(title ?? pin.title)) unnamed.push(pin.id);
        else if (title || notes) custom.push({ id: pin.id, title, notes });
        else plain.push(pin.id);
      }

      // Still conditional, as before (the rows are locked, so this always holds)
      const stillWaiting = { status: 'PENDING' as const, duplicateOfId: null };
      const done: string[] = [];
      if (plain.length > 0) {
        const rows = await tx.pin.updateManyAndReturn({
          where: { id: { in: plain }, ...stillWaiting },
          data: { ...decision, moderationNotes: null },
          select: { id: true },
        });
        done.push(...rows.map((p) => p.id));
      }
      for (const c of custom) {
        const rows = await tx.pin.updateManyAndReturn({
          where: { id: c.id, ...stillWaiting },
          data: { ...decision, ...(c.title && { title: c.title }), moderationNotes: c.notes || null },
          select: { id: true },
        });
        done.push(...rows.map((p) => p.id));
      }
      return { done, unnamed };
    });

    const accounted = new Set([...done, ...unnamed]);
    const notPending = [...requested.keys()].filter((id) => !accounted.has(id));

    return NextResponse.json({ done, unnamed, notPending });
  } catch (error) {
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error moderating pins in bulk', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
