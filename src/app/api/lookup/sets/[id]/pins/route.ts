/**
 * SET PINS MANAGEMENT API
 * =======================
 * Endpoints for managing pins within a set
 *
 * GET /api/lookup/sets/[id]/pins - Get all pins in a set
 * POST /api/lookup/sets/[id]/pins - Add pins to a set
 * DELETE /api/lookup/sets/[id]/pins - Remove pins from a set
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { logError } from '@/lib/log';
import { pinFor } from '@/lib/pin-response';
import { canEditPin, visiblePinsWhere } from '@/lib/pin-access';
import { addPinsRefusal, canAddPinsToSet, canSeeSet } from '@/lib/set-access';
import { describe, recordChange, snapshotOf, type SetSnapshot } from '@/lib/set-history';
import { isStaff, type Viewer } from '@/lib/pin-access';
import { MAX_SET_PINS } from '@/lib/validations';
import { lockPins, lockSets, lockedTransaction, type Tx } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';

// A moderator's change to a set's pins goes into its history. (A contributor
// changing their own unpublished set isn't logged: it isn't public yet.)
async function logStaffChange(tx: Tx, setId: string, before: SetSnapshot | null, viewer: Viewer) {
  if (!before || !isStaff(viewer)) return;
  const after = await snapshotOf(setId, tx);
  const details = after ? await describe(before, after, tx) : [];
  if (details.length > 0) await recordChange(tx, { setId, actorId: viewer.id, kind: 'EDITED', details });
}

const mergedRefusal = () =>
  NextResponse.json({ error: 'One of these pins was merged into another pin. Reload and try again.' }, { status: 409 });
const editRefusal = () =>
  NextResponse.json({ error: 'Only moderators can change the sets of an approved pin' }, { status: 403 });

const managePinsSchema = z.object({
  pinIds: z.array(z.string()).min(1, 'At least one pin ID is required'),
});

// Adding: at most a whole set's worth of pins at once
const addPinsSchema = z.object({
  pinIds: z.array(z.string()).min(1, 'At least one pin ID is required').max(MAX_SET_PINS, `At most ${MAX_SET_PINS} pins at once`),
});

// GET /api/lookup/sets/[id]/pins - Get all pins in a set
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;

    const set = await prisma.set.findUnique({
      where: { id },
      include: {
        pins: {
          // only pins this viewer may see (no one else's pending pins)
          where: { pin: visiblePinsWhere(session.user) },
          orderBy: [{ position: 'asc' }, { pin: { title: 'asc' } }],
          include: {
            pin: {
              include: {
                photos: {
                  take: 1,
                  orderBy: { createdAt: 'asc' },
                },
                franchise: true,
                characters: {
                  include: {
                    character: true,
                  },
                },
                // the viewer's own copy / wish only, never anyone else's
                collectionItems: {
                  where: { userId: session.user.id },
                  select: { kind: true },
                },
              },
            },
          },
        },
      },
    });

    if (!set || !canSeeSet(set, session.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }

    // Flatten to just the pins; myKinds says whether the viewer owns /
    // wishes for each one
    const pins = set.pins.map(({ pin: { collectionItems, ...pin } }) => ({
      ...pinFor(pin, session.user),
      myKinds: collectionItems.map((i) => i.kind),
    }));

    return NextResponse.json(pins);
  } catch (error) {
    logError('[SET PINS] Error fetching pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/lookup/sets/[id]/pins - Add pins to a set
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const body = await req.json();
    const validated = addPinsSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { pinIds } = validated.data;

    // Verify set exists
    const set = await prisma.set.findUnique({
      where: { id },
    });

    if (!set || !canSeeSet(set, session.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }
    // Non-staff: only their own set while it is pending or needs revision
    if (!canAddPinsToSet(set, session.user)) {
      return NextResponse.json({ error: addPinsRefusal(set) }, { status: 403 });
    }

    // Verify all pins exist
    const pins = await prisma.pin.findMany({
      where: {
        id: { in: pinIds },
      },
      select: { status: true, createdById: true, duplicateOfId: true },
    });

    if (pins.length !== pinIds.length) {
      return NextResponse.json(
        { error: 'One or more pins not found' },
        { status: 404 }
      );
    }
    if (pins.some((pin) => pin.duplicateOfId)) return mergedRefusal();

    // Set membership is catalog data: staff, or the submitter until approval
    if (pins.some((pin) => !canEditPin(pin, session.user))) return editRefusal();

    // Lock order (src/lib/pin-lock.ts): the pins (shared, so none can be
    // merged or removed meanwhile), then the set; then everything is checked
    // again as it is now.
    const refusal = await lockedTransaction(async (tx) => {
      const locked = await lockPins(tx, pinIds, 'share');
      if ((await lockSets(tx, [id], 'share')).length === 0) {
        return NextResponse.json({ error: 'Set not found' }, { status: 404 });
      }
      const current = await tx.set.findUnique({ where: { id } });
      if (!current || !canSeeSet(current, session.user)) {
        return NextResponse.json({ error: 'Set not found' }, { status: 404 });
      }
      if (!canAddPinsToSet(current, session.user)) {
        return NextResponse.json({ error: addPinsRefusal(current) }, { status: 403 });
      }
      if (locked.length !== new Set(pinIds).size) {
        return NextResponse.json({ error: 'One or more pins not found' }, { status: 404 });
      }
      if (locked.some((pin) => pin.duplicateOfId)) return mergedRefusal();
      if (locked.some((pin) => !canEditPin(pin, session.user))) return editRefusal();

      // Add pins to the end of the set (skipDuplicates: pins already in it
      // keep their place)
      const before = await snapshotOf(id, tx);
      const last = await tx.pinOnSet.aggregate({ where: { setId: id }, _max: { position: true } });
      const start = (last._max.position ?? 0) + 1;
      await tx.pinOnSet.createMany({
        data: pinIds.map((pinId, i) => ({
          pinId,
          setId: id,
          position: start + i,
        })),
        skipDuplicates: true,
      });
      await logStaffChange(tx, id, before, session.user);
      return null;
    });
    if (refusal) return refusal;

    return NextResponse.json({
      message: `Successfully added ${pinIds.length} pin(s) to set`,
    });
  } catch (error) {
    const conflict = lockErrorResponse(error);
    if (conflict) return conflict;
    logError('[SET PINS] Error adding pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/lookup/sets/[id]/pins - Remove pins from a set
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const body = await req.json();
    const validated = managePinsSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { pinIds } = validated.data;

    const set = await prisma.set.findUnique({ where: { id } });
    if (!set || !canSeeSet(set, session.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }

    // Remove pins from set
    const pins = await prisma.pin.findMany({
      where: { id: { in: pinIds } },
      select: { status: true, createdById: true, duplicateOfId: true },
    });
    if (pins.some((pin) => pin.duplicateOfId)) return mergedRefusal();
    if (pins.some((pin) => !canEditPin(pin, session.user))) return editRefusal();

    // Same lock order as adding; checked again under the locks
    const refusal = await lockedTransaction(async (tx) => {
      const locked = await lockPins(tx, pinIds, 'share');
      await lockSets(tx, [id], 'share');
      const current = await tx.set.findUnique({ where: { id } });
      if (!current || !canSeeSet(current, session.user)) {
        return NextResponse.json({ error: 'Set not found' }, { status: 404 });
      }
      if (locked.some((pin) => pin.duplicateOfId)) return mergedRefusal();
      if (locked.some((pin) => !canEditPin(pin, session.user))) return editRefusal();

      const before = await snapshotOf(id, tx);
      await tx.pinOnSet.deleteMany({
        where: {
          setId: id,
          pinId: { in: pinIds },
        },
      });
      await logStaffChange(tx, id, before, session.user);
      return null;
    });
    if (refusal) return refusal;

    return NextResponse.json({
      message: `Successfully removed ${pinIds.length} pin(s) from set`,
    });
  } catch (error) {
    const conflict = lockErrorResponse(error);
    if (conflict) return conflict;
    logError('[SET PINS] Error removing pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
