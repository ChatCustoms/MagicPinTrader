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

    // Update pin
    // Only sets this user can see are changed: links to sets hidden from
    // them (someone else's submission, archived sets) stay
    let setChanges: { deleteMany: { setId: { in: string[] } }; create: Awaited<ReturnType<typeof pinSetLinks>> } | undefined;
    if (data.setIds) {
      const current = await prisma.pinOnSet.findMany({
        where: { pinId: id, set: visibleSetsWhere(session.user) },
        select: { setId: true },
      });
      const all = await prisma.pinOnSet.findMany({ where: { pinId: id }, select: { setId: true } });
      setChanges = {
        deleteMany: { setId: { in: current.map((l) => l.setId).filter((sid) => !data.setIds!.includes(sid)) } },
        create: await pinSetLinks(data.setIds, session.user, all.map((l) => l.setId)),
      };
    }

    const pin = await prisma.pin.update({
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

    return NextResponse.json(pinFor(pin, session.user));
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    // Another request took the UPC/SKU between the check and the write
    if (isUpcUniqueViolation(error)) return upcTakenResponse();
    logError('Error updating pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/pins/[id] - Delete pin
export async function DELETE(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;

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

    // Submitters may withdraw their own pin until it is approved; after that
    // only admins may delete catalog pins
    const isSubmitter = existingPin.createdById === session.user.id;
    const allowed =
      session.user.role === 'ADMIN' || (isSubmitter && existingPin.status !== 'APPROVED');
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Never delete other people's collection items along with a catalog pin
    const othersItems = await prisma.collectionItem.count({
      where: { pinId: id, userId: { not: session.user.id } },
    });
    if (othersItems > 0) {
      return NextResponse.json(
        { error: 'Other collectors have this pin. Merge it into another pin instead of deleting it.' },
        { status: 409 }
      );
    }

    // Files to remove from Cloudinary once the records are gone
    const [photos, ownItems] = await Promise.all([
      prisma.photo.findMany({ where: { pinId: id }, select: { url: true } }),
      prisma.collectionItem.findMany({ where: { pinId: id, userId: session.user.id }, select: { photoUrl: true } }),
    ]);

    // The caller's own copies go with it (photos, sets, fingerprints cascade)
    await prisma.$transaction([
      prisma.collectionItem.deleteMany({ where: { pinId: id, userId: session.user.id } }),
      prisma.pin.delete({ where: { id } }),
    ]);
    deleteFilesLater([...photos.map((p) => p.url), ...ownItems.map((i) => i.photoUrl)]);

    return NextResponse.json({ message: 'Pin deleted successfully' });
  } catch (error) {
    logError('Error deleting pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
