import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createTradeListingSchema } from '@/lib/validations';
import { logError } from '@/lib/log';

// GET /api/trade - List all trade listings with filters
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const userId = searchParams.get('userId'); // Filter by user

    const listings = await prisma.tradeListing.findMany({
      where: {
        ...(status && { status: status as any }),
        ...(userId && { userId }),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        pin: {
          include: {
            photos: {
              take: 1,
              orderBy: { createdAt: 'asc' },
            },
            franchise: true,
            sets: {
              include: { set: true },
            },
            characters: {
              include: { character: true },
            },
          },
        },
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return NextResponse.json(listings);
  } catch (error) {
    logError('Error fetching trade listings', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/trade - Create new trade listing
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createTradeListingSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { pinId, note } = validated.data;

    // Verify pin exists and belongs to user
    const pin = await prisma.pin.findUnique({
      where: { id: pinId },
    });

    if (!pin) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    if (pin.createdById !== session.user.id) {
      return NextResponse.json(
        { error: 'You can only list your own pins for trade' },
        { status: 403 }
      );
    }

    // Check if already listed
    const existing = await prisma.tradeListing.findFirst({
      where: {
        pinId,
        userId: session.user.id,
        status: { in: ['LISTED', 'PENDING'] },
      },
    });

    if (existing) {
      return NextResponse.json(
        { error: 'Pin is already listed for trade' },
        { status: 409 }
      );
    }

    const listing = await prisma.tradeListing.create({
      data: {
        pinId,
        userId: session.user.id,
        note: note || null,
        status: 'LISTED',
      },
      include: {
        pin: {
          include: {
            photos: true,
            franchise: true,
          },
        },
      },
    });

    return NextResponse.json(listing, { status: 201 });
  } catch (error) {
    logError('Error creating trade listing', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
