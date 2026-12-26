import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { z } from 'zod';
import { canEditPin, canSeePin } from '@/lib/pin-access';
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

    const existingCount = await prisma.photo.count({ where: { pinId: id } });
    if (existingCount + photoUrls.length > MAX_PHOTOS_PER_PIN) {
      return NextResponse.json(
        { error: `A pin can have at most ${MAX_PHOTOS_PER_PIN} photos` },
        { status: 400 }
      );
    }

    // Add photos to pin
    await prisma.photo.createMany({
      data: photoUrls.map((url) => ({
        pinId: id,
        url,
        uploadedById: session.user.id,
      })),
    });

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

    const removed = await prisma.photo.findMany({
      where: { id: { in: photoIds }, pinId: id },
      select: { url: true },
    });

    // Delete photos and their fingerprints, so a deleted photo can't still match
    await prisma.$transaction([
      prisma.pinFingerprint.deleteMany({
        where: { pinId: id, photoId: { in: photoIds } },
      }),
      prisma.photo.deleteMany({
        where: {
          id: { in: photoIds },
          pinId: id, // Ensure photos belong to this pin
        },
      }),
    ]);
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
    logError('Error deleting photos', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
