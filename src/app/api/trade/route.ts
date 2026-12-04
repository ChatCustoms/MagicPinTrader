import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createTradeListingSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';

// A listing offers one of the lister's OWNED collection items. It is shown
// as { ...listing, pin, user }: the pin and the lister's name, never the
// lister's collection details.
const listingInclude = {
  collectionItem: {
    select: {
      pin: {
        include: {
          photos: { take: 1, orderBy: { createdAt: 'asc' as const } },
          franchise: true,
          sets: { include: { set: true } },
          characters: { include: { character: true } },
        },
      },
      user: { select: { id: true, name: true } },
    },
  },
};

function present<T extends { collectionItem: { pin: unknown; user: unknown } }>(listing: T) {
  const { collectionItem, ...rest } = listing;
  return { ...rest, pin: collectionItem.pin, user: collectionItem.user };
}

const STATUSES = ['LISTED', 'PENDING', 'TRADED'] as const;
type ListingStatus = (typeof STATUSES)[number];

// GET /api/trade - List trade listings (optional ?status= and ?userId=)
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get('status');
    const status = STATUSES.find((s) => s === statusParam);
    const userId = searchParams.get('userId'); // listings by one user

    const listings = await prisma.tradeListing.findMany({
      where: {
        ...(status && { status: status as ListingStatus }),
        collectionItem: {
          ...(userId && { userId }),
          // only pins the viewer may see
          pin: visiblePinsWhere(session.user),
        },
      },
      orderBy: { createdAt: 'desc' },
      include: listingInclude,
    });

    return NextResponse.json(listings.map(present));
  } catch (error) {
    logError('Error fetching trade listings', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/trade - List one of my owned pins for trade
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const validated = createTradeListingSchema.safeParse(await req.json());
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const { collectionItemId, note } = validated.data;

    // Someone else's item id reads as missing
    const item = await prisma.collectionItem.findUnique({
      where: { id: collectionItemId },
      select: { userId: true, kind: true, pin: { select: { status: true } } },
    });
    if (!item || item.userId !== session.user.id) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }
    if (item.kind !== 'OWNED') {
      return NextResponse.json(
        { error: 'Only pins you own can be listed for trade' },
        { status: 400 }
      );
    }
    // Others can't see a pending pin, so it can't be offered yet
    if (item.pin.status !== 'APPROVED') {
      return NextResponse.json(
        { error: 'A pin can be listed for trade once it is approved' },
        { status: 400 }
      );
    }

    const existing = await prisma.tradeListing.findFirst({
      where: { collectionItemId, status: { in: ['LISTED', 'PENDING'] } },
    });
    if (existing) {
      return NextResponse.json(
        { error: 'Pin is already listed for trade' },
        { status: 409 }
      );
    }

    const listing = await prisma.tradeListing.create({
      data: { collectionItemId, note: note || null, status: 'LISTED' },
      include: listingInclude,
    });

    return NextResponse.json(present(listing), { status: 201 });
  } catch (error) {
    logError('Error creating trade listing', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
