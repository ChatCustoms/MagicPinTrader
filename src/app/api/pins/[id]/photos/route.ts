import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { z } from 'zod';
import { canEditPin, canSeePin } from '@/lib/pin-access';
import { lockPinToChange, lockedTransaction, requireActivePin } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';
import { logError } from '@/lib/log';
import { pinFor } from '@/lib/pin-response';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';

const MAX_PHOTOS_PER_PIN = 5;
const addPhotosSchema = z.object({
  photoUrls: z.array(z.string().max(500)).min(1).max(MAX_PHOTOS_PER_PIN),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/pins/[id]/photos - Add photos to a pin
export async function POST(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await req.json();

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
    requireActivePin(existingPin); // merged: 409, change the pin kept
    // Catalog photos follow the pin's edit rule: staff, or the submitter until approval
    if (!canEditPin(existingPin, session.user)) {
      return NextResponse.json({ error: 'Only moderators can change photos of an approved pin' }, { status: 403 });
    }

    const parsed = addPhotosSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'photoUrls must be a list of 1 to 5 photo URLs' },
        { status: 400 }
      );
    }
    const { photoUrls } = parsed.data;

    // Photos must be images the uploader put in their own Cloudinary folder
    if (photoUrls.some((url) => !isOwnCloudinaryUrl(url, session.user.id))) {
      return NextResponse.json({ error: 'Invalid photo URL' }, { status: 400 });
    }

    // Checked again with the pin locked (FOR SHARE), so it can't be merged or
    // deleted while its photos are added, and the count can't go stale
    const outcome = await lockedTransaction(async (tx) => {
      const locked = await lockPinToChange(tx, id, session.user);
      if (!canEditPin(locked, session.user)) return 'forbidden' as const;
      const existingCount = await tx.photo.count({ where: { pinId: id } });
      if (existingCount + photoUrls.length > MAX_PHOTOS_PER_PIN) return 'too many' as const;
      await tx.photo.createMany({
        data: photoUrls.map((url) => ({
          pinId: id,
          url,
          uploadedById: session.user.id,
        })),
      });
      return 'added' as const;
    });
    if (outcome === 'forbidden') {
      return NextResponse.json({ error: 'Only moderators can change photos of an approved pin' }, { status: 403 });
    }
    if (outcome === 'too many') {
      return NextResponse.json(
        { error: `A pin can have at most ${MAX_PHOTOS_PER_PIN} photos` },
        { status: 400 }
      );
    }

    // Return updated pin with photos
    const pin = await prisma.pin.findUnique({
      where: { id },
      include: {
        photos: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    return NextResponse.json(pin && pinFor(pin, session.user));
  } catch (error) {
    const locked = lockErrorResponse(error);
    if (locked) return locked;
    logError('Error adding photos', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/pins/[id]/photos - Delete photos from a pin
export async function DELETE(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await req.json();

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
    requireActivePin(existingPin); // merged: 409, change the pin kept
    // Catalog photos follow the pin's edit rule: staff, or the submitter until approval
    if (!canEditPin(existingPin, session.user)) {
      return NextResponse.json({ error: 'Only moderators can change photos of an approved pin' }, { status: 403 });
    }

    const { photoIds } = body;

    if (!photoIds || !Array.isArray(photoIds) || photoIds.length === 0) {
      return NextResponse.json(
        { error: 'photoIds must be a non-empty array' },
        { status: 400 }
      );
    }

    // Delete photos and their fingerprints, so a deleted photo can't still
    // match; with the pin locked and checked again (not merged meanwhile)
    const removed = await lockedTransaction(async (tx) => {
      const locked = await lockPinToChange(tx, id, session.user);
      if (!canEditPin(locked, session.user)) return null;
      const photos = await tx.photo.findMany({
        where: { id: { in: photoIds }, pinId: id },
        select: { url: true },
      });
      await tx.pinFingerprint.deleteMany({
        where: { pinId: id, photoId: { in: photoIds } },
      });
      await tx.photo.deleteMany({
        where: {
          id: { in: photoIds },
          pinId: id, // Ensure photos belong to this pin
        },
      });
      return photos;
    });
    if (!removed) {
      return NextResponse.json({ error: 'Only moderators can change photos of an approved pin' }, { status: 403 });
    }
    deleteFilesLater(removed.map((p) => p.url));

    // Return updated pin with photos
    const pin = await prisma.pin.findUnique({
      where: { id },
      include: {
        photos: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    return NextResponse.json(pin && pinFor(pin, session.user));
  } catch (error) {
    const locked = lockErrorResponse(error);
    if (locked) return locked;
    logError('Error deleting photos', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
