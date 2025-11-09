import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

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

    if (existingPin.createdById !== session.user.id && session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { photoUrls } = body;

    if (!photoUrls || !Array.isArray(photoUrls) || photoUrls.length === 0) {
      return NextResponse.json(
        { error: 'photoUrls must be a non-empty array' },
        { status: 400 }
      );
    }

    // Add photos to pin
    await prisma.photo.createMany({
      data: photoUrls.map((url: string) => ({
        pinId: id,
        url,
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

    return NextResponse.json(pin);
  } catch (error) {
    console.error('Error adding photos:', error);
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

    if (existingPin.createdById !== session.user.id && session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { photoIds } = body;

    if (!photoIds || !Array.isArray(photoIds) || photoIds.length === 0) {
      return NextResponse.json(
        { error: 'photoIds must be a non-empty array' },
        { status: 400 }
      );
    }

    // Delete photos
    await prisma.photo.deleteMany({
      where: {
        id: { in: photoIds },
        pinId: id, // Ensure photos belong to this pin
      },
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

    return NextResponse.json(pin);
  } catch (error) {
    console.error('Error deleting photos:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
