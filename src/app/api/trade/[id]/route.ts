import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { updateTradeListingSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { publicPin } from '@/lib/pin-response';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// PATCH /api/trade/[id] - Update trade listing status
export async function PATCH(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await req.json();

    // Check if listing exists
    const listing = await prisma.tradeListing.findUnique({
      where: { id },
      select: { collectionItem: { select: { userId: true } } },
    });

    if (!listing) {
      return NextResponse.json(
        { error: 'Trade listing not found' },
        { status: 404 }
      );
    }

    // Only listing owner can update
    if (listing.collectionItem.userId !== session.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const validated = updateTradeListingSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const updated = await prisma.tradeListing.update({
      where: { id },
      data: {
        status: validated.data.status,
        note: validated.data.note,
      },
      include: {
        collectionItem: {
          select: {
            pin: { include: { photos: true, franchise: true } },
            user: { select: { id: true, name: true } },
          },
        },
      },
    });

    const { collectionItem, ...rest } = updated;
    return NextResponse.json({ ...rest, pin: publicPin(collectionItem.pin), user: collectionItem.user });
  } catch (error) {
    logError('Error updating trade listing', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/trade/[id] - Delete trade listing
export async function DELETE(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;

    const listing = await prisma.tradeListing.findUnique({
      where: { id },
      select: { collectionItem: { select: { userId: true } } },
    });

    if (!listing) {
      return NextResponse.json(
        { error: 'Trade listing not found' },
        { status: 404 }
      );
    }

    if (listing.collectionItem.userId !== session.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await prisma.tradeListing.delete({
      where: { id },
    });

    return NextResponse.json({ message: 'Trade listing deleted' });
  } catch (error) {
    logError('Error deleting trade listing', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
