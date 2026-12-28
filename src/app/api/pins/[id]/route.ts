import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { pinSetsFor, visibleSetsWhere } from '@/lib/set-access';
import { SetSubmissionError, pinSetLinks } from '@/lib/set-submission';
import { unknownPinRelation } from '@/lib/pin-relations';
import { presentTrader, traderSelect } from '@/lib/trader';
import { isUpcUniqueViolation, upcConflict, upcTakenResponse } from '@/lib/pin-upc';
import { updatePinSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';
import { canEditPin, canSeePin, isStaff } from '@/lib/pin-access';
import { pinFor } from '@/lib/pin-response';
import { PinConflict, TRY_AGAIN, isLockConflict, lockPinToChange, lockPins, lockSets, lockedTransaction } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';
import { contributorFeedback, mayResubmit, resubmitAvailableAt, resubmitBlocked } from '@/lib/pin-feedback';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/pins/[id] - Get single pin with all details
export async function GET(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;

    const pin = await prisma.pin.findUnique({
      where: { id },
      include: {
        photos: {
          orderBy: { createdAt: 'asc' },
        },
        franchise: true,
        sets: pinSetsFor(session.user),
        characters: {
          include: { character: true },
        },
        tags: {
          include: { tag: true },
        },
        createdBy: {
          select: {
            id: true,
            name: true,
          },
        },
        // The caller's own copies only; other users' collections stay private
        collectionItems: {
          where: { userId: session.user.id },
          include: { tradeListings: { where: { status: { in: ['LISTED', 'PENDING'] } } } },
        },
      },
    });

    // A pin merged into another: send the caller to the kept pin, if they
    // may see it (staff included: the duplicate is kept only as a record)
    if (pin?.duplicateOfId) {
      const kept = await prisma.pin.findUnique({
        where: { id: pin.duplicateOfId },
        select: { id: true, title: true, status: true, createdById: true, duplicateOfId: true },
      });
      if (kept && canSeePin(kept, session.user)) {
        return NextResponse.json({ mergedInto: { id: kept.id, title: kept.title } });
      }
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    // Pins the caller may not see get the same 404 as missing ones, so
    // their existence isn't revealed
    if (!pin || !canSeePin(pin, session.user)) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    // Open trade listings for this pin: who offers it, never their collection details
    const listings = await prisma.tradeListing.findMany({
      where: { status: 'LISTED', collectionItem: { pinId: id } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        note: true,
        status: true,
        createdAt: true,
        collectionItem: { select: { user: { select: traderSelect } } },
      },
    });

    // Editors see which photos already have a fingerprint (for photo matching)
    const canEdit = canEditPin(pin, session.user);
    const fingerprinted = canEdit
      ? (await prisma.pinFingerprint.findMany({ where: { pinId: id }, select: { photoId: true } }))
          .map((f) => f.photoId)
          .filter((v): v is string => !!v)
      : undefined;

    // The caller's own report on this pin, if any
    const myReport = await prisma.report.findUnique({
      where: { pinId_reporterId: { pinId: id, reporterId: session.user.id } },
      select: { reason: true, details: true, status: true, createdAt: true },
    });

    // Staff-only fields (moderator's note, submitter, moderator) only for staff
    const { collectionItems, ...catalog } = pin;
    return NextResponse.json({
      ...pinFor(catalog, session.user),
      myItems: collectionItems,
      tradeListings: listings.map(({ collectionItem, ...l }) => ({ ...l, user: presentTrader(collectionItem.user) })),
      canEdit,
      isStaff: isStaff(session.user),
      myReport,
      // The moderator's note on the caller's own rejected (or resubmitted)
      // pin; null for anyone else (src/lib/pin-feedback.ts)
      myFeedback: contributorFeedback(pin, session.user),
      canResubmit:
        mayResubmit(pin, session.user) && resubmitBlocked(pin) === null && resubmitAvailableAt(pin, session.user) === null,
      // A rejected pin its contributor can resubmit later: when (ISO)
      resubmitAfter:
        mayResubmit(pin, session.user) && resubmitBlocked(pin) === null
          ? (resubmitAvailableAt(pin, session.user)?.toISOString() ?? null)
          : null,
      ...(fingerprinted && { fingerprintedPhotoIds: fingerprinted }),
    });
  } catch (error) {
    logError('Error fetching pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH /api/pins/[id] - Update pin
export async function PATCH(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await req.json().catch(() => null);

    // Check if pin exists and user has permission
    const existingPin = await prisma.pin.findUnique({
      where: { id },
    });

    if (!existingPin) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    if (!canSeePin(existingPin, session.user)) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    if (existingPin.duplicateOfId) {
      return NextResponse.json({ error: 'This pin was merged into another pin', keptPinId: existingPin.duplicateOfId }, { status: 409 });
    }
    // Approved catalog pins are edited by staff only; others report wrong info
    if (!canEditPin(existingPin, session.user)) {
      return NextResponse.json({ error: 'Only moderators can edit an approved pin' }, { status: 403 });
    }

    const validated = updatePinSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const data = validated.data;

    // Unknown franchise, character or tag ids: 400, not a failed write
    const unknown = await unknownPinRelation(data);
    if (unknown) {
      return NextResponse.json({ error: unknown }, { status: 400 });
    }
    // A UPC/SKU another pin already has: 409, the same whoever holds it
    const upcTaken = await upcConflict(data.upcSku, session.user, id);
    if (upcTaken) return upcTaken;

    // Lock order (src/lib/pin-lock.ts): the pin itself (for update, so no
    // merge, removal or attachment runs at the same moment), then the sets
    // whose links change; everything is checked again under the locks.
    const pin = await lockedTransaction(async (tx) => {
      const locked = await lockPinToChange(tx, id, session.user, 'update');
      if (!canEditPin(locked, session.user)) {
        throw new PinConflict('Only moderators can edit an approved pin', undefined, 403);
      }

      // Only sets this user can see are changed: links to sets hidden from
      // them (someone else's submission, archived sets) stay
      let setChanges: { deleteMany: { setId: { in: string[] } }; create: Awaited<ReturnType<typeof pinSetLinks>> } | undefined;
      if (data.setIds) {
        const all = await tx.pinOnSet.findMany({ where: { pinId: id }, select: { setId: true } });
        await lockSets(tx, [...all.map((l) => l.setId), ...data.setIds], 'share');
        const current = await tx.pinOnSet.findMany({
          where: { pinId: id, set: visibleSetsWhere(session.user) },
          select: { setId: true },
        });
        setChanges = {
          deleteMany: { setId: { in: current.map((l) => l.setId).filter((sid) => !data.setIds!.includes(sid)) } },
          create: await pinSetLinks(data.setIds, session.user, all.map((l) => l.setId), tx),
        };
      }

      return tx.pin.update({
        where: { id },
        data: {
          ...(data.title !== undefined && { title: data.title }),
          ...(data.description !== undefined && { description: data.description }),
          ...(data.releaseDate !== undefined && {
            releaseDate: data.releaseDate ? new Date(data.releaseDate) : null,
          }),
          ...(data.releaseYear !== undefined && { releaseYear: data.releaseYear }),
          ...(data.manufacturer !== undefined && { manufacturer: data.manufacturer }),
          ...(data.backstampText !== undefined && { backstampText: data.backstampText }),
          ...(data.isLimitedEdition !== undefined && { isLimitedEdition: data.isLimitedEdition }),
          ...(data.editionSize !== undefined && { editionSize: data.editionSize }),
          ...(data.finish !== undefined && { finish: data.finish }),
          ...(data.colorway !== undefined && { colorway: data.colorway }),
          ...(data.dimensions !== undefined && { dimensions: data.dimensions }),
          ...(data.weight !== undefined && { weight: data.weight }),
          ...(data.priceOriginal !== undefined && { priceOriginal: data.priceOriginal }),
          ...(data.upcSku !== undefined && { upcSku: data.upcSku }),
          ...(data.franchiseId !== undefined && { franchiseId: data.franchiseId }),

          // Update relations if provided
          // Only sets this user can see are changed: links to sets hidden
          // from them (someone else's submission, archived sets) stay
          ...(setChanges && { sets: setChanges }),

          ...(data.characterIds && {
            characters: {
              deleteMany: {},
              create: data.characterIds.map(characterId => ({
                character: { connect: { id: characterId } },
              })),
            },
          }),

          ...(data.tagIds && {
            tags: {
              deleteMany: {},
              create: data.tagIds.map(tagId => ({
                tag: { connect: { id: tagId } },
              })),
            },
          }),
        },
        include: {
          photos: true,
          franchise: true,
          sets: pinSetsFor(session.user),
          characters: {
            include: { character: true },
          },
          tags: {
            include: { tag: true },
          },
        },
      });
    });

    return NextResponse.json(pinFor(pin, session.user));
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    // Another request took the UPC/SKU between the check and the write
    if (isUpcUniqueViolation(error)) return upcTakenResponse();
    const conflict = lockErrorResponse(error);
    if (conflict) return conflict;
    logError('Error updating pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/pins/[id] - Delete pin
//
// Locked in the order in pin-lock.ts: the pin (with any pins merged into it,
// whose link to it the delete clears), then the sets using it as a cover
// (cleared too), and only then are the caller's items and the pin deleted.
// Everything is checked again under the locks, so a merge or a new
// collector arriving at the same moment is either waited for or refused.
export async function DELETE(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const user = session.user;

    const { id } = await context.params;

    const outcome = await lockedTransaction(async (tx) => {
      const mergedInto = async () =>
        (await tx.pin.findMany({ where: { duplicateOfId: id }, select: { id: true } })).map((p) => p.id);
      const chain = await mergedInto();
      const locked = await lockPins(tx, [id, ...chain], 'update');
      if (!locked.some((p) => p.id === id)) return { status: 404 as const, error: 'Pin not found' };
      if ((await mergedInto()).some((m) => !locked.some((p) => p.id === m))) {
        throw new PinConflict(TRY_AGAIN); // merged into just before the lock
      }

      // Check if pin exists and user has permission
      const existingPin = await tx.pin.findUnique({ where: { id } });
      if (!existingPin || !canSeePin(existingPin, user)) {
        return { status: 404 as const, error: 'Pin not found' };
      }

      // Submitters may withdraw their own pin until it is approved; after that
      // only admins may delete catalog pins
      const isSubmitter = existingPin.createdById === user.id;
      const allowed = user.role === 'ADMIN' || (isSubmitter && existingPin.status !== 'APPROVED');
      if (!allowed) {
        return { status: 403 as const, error: 'Forbidden' };
      }

      // Never delete other people's collection items along with a catalog pin
      const othersItems = await tx.collectionItem.count({
        where: { pinId: id, userId: { not: user.id } },
      });
      if (othersItems > 0) {
        return { status: 409 as const, error: 'Other collectors have this pin. Merge it into another pin instead of deleting it.' };
      }

      // Files to remove from Cloudinary once the records are gone
      const [photos, ownItems, covers] = await Promise.all([
        tx.photo.findMany({ where: { pinId: id }, select: { url: true } }),
        tx.collectionItem.findMany({ where: { pinId: id, userId: user.id }, select: { photoUrl: true } }),
        tx.set.findMany({ where: { coverPinId: id }, select: { id: true } }),
      ]);
      await lockSets(tx, covers.map((c) => c.id), 'no key update');

      // The caller's own copies go with it (photos, sets, fingerprints cascade)
      await tx.collectionItem.deleteMany({ where: { pinId: id, userId: user.id } });
      await tx.pin.delete({ where: { id } });
      return { status: 200 as const, files: [...photos.map((p) => p.url), ...ownItems.map((i) => i.photoUrl)] };
    });

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    deleteFilesLater(outcome.files);

    return NextResponse.json({ message: 'Pin deleted successfully' });
  } catch (error) {
    if (error instanceof PinConflict) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error deleting pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
