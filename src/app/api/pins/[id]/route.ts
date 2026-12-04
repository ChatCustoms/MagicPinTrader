import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { updatePinSchema } from '@/lib/validations';
import { logError } from '@/lib/log';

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
        sets: {
          include: { set: true },
        },
        characters: {
          include: { character: true },
        },
        tags: {
          include: { tag: true },
        },
        acquisition: true,
        tradeListings: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        pricePoints: {
          orderBy: { date: 'desc' },
        },
        createdBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!pin) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    const isOwner = pin.createdById === session.user.id;
    const isStaff =
      session.user.role === 'MODERATOR' || session.user.role === 'ADMIN';

    // Pins that aren't approved are visible only to their creator and staff.
    // Reply 404 rather than 403 so the existence of the pin isn't revealed.
    if (pin.status !== 'APPROVED' && !isOwner && !isStaff) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    // Acquisition details (price paid, where, notes) are private to the owner.
    return NextResponse.json(isOwner ? pin : { ...pin, acquisition: null });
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
    const body = await req.json();

    // Check if pin exists and user has permission
    const existingPin = await prisma.pin.findUnique({
      where: { id },
    });

    if (!existingPin) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    // Only allow creator or admin to update
    if (existingPin.createdById !== session.user.id && session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const validated = updatePinSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const data = validated.data;

    // Update pin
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
        ...(data.setIds && {
          sets: {
            deleteMany: {},
            create: data.setIds.map(setId => ({
              set: { connect: { id: setId } },
            })),
          },
        }),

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
        sets: {
          include: { set: true },
        },
        characters: {
          include: { character: true },
        },
        tags: {
          include: { tag: true },
        },
        acquisition: true,
      },
    });

    return NextResponse.json(pin);
  } catch (error) {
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

    // Only allow creator or admin to delete
    if (existingPin.createdById !== session.user.id && session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Delete pin (cascade will handle related records)
    await prisma.pin.delete({
      where: { id },
    });

    return NextResponse.json({ message: 'Pin deleted successfully' });
  } catch (error) {
    logError('Error deleting pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
