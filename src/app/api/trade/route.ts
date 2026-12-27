import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createTradeListingSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';
import { listingInclude, presentListing as present } from '@/lib/trade';

// A listing offers one of the lister's OWNED collection items (see src/lib/trade.ts).

const STATUSES = ['LISTED', 'PENDING', 'TRADED'] as const;
type ListingStatus = (typeof STATUSES)[number];

// Page size: default and largest
const LISTINGS_PAGE_SIZE = 50;
const LISTINGS_MAX_PAGE_SIZE = 100;

const listQuerySchema = z.object({
  status: z.enum(STATUSES, { error: 'status must be LISTED, PENDING or TRADED' }).optional(),
  userId: z.string().max(100, 'userId is too long').optional(),
  limit: z.coerce
    .number({ error: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(LISTINGS_MAX_PAGE_SIZE, `limit can be at most ${LISTINGS_MAX_PAGE_SIZE}`)
    .default(LISTINGS_PAGE_SIZE),
  cursor: z.string().max(200, 'Invalid cursor').optional(),
});

// A page ends at a listing; the next page starts after its (createdAt, id).
// The cursor carries only those two values (never looked up as a row), so
// it reveals nothing about listings the viewer can't see, and listings
// with the same timestamp are ordered by id: none repeated or skipped.
type Cursor = { createdAt: Date; id: string };

function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify([c.createdAt.toISOString(), c.id])).toString('base64url');
}

function decodeCursor(raw: string): Cursor | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [at, id] = value;
    if (typeof at !== 'string' || typeof id !== 'string' || id.length === 0 || id.length > 100) return null;
    const createdAt = new Date(at);
    if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== at) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

// GET /api/trade - List trade listings, newest first, a page at a time.
//   ?status=LISTED|PENDING|TRADED  ?userId=  (listings by one user)
//   ?limit=1-100 (default 50)  ?cursor= (nextCursor from the previous page)
// -> { listings, nextCursor, counts }
//   nextCursor: null on the last page
//   counts: listings per status for the same userId filter (status itself
//   ignored, so a tab can show every status's total), counting only pins
//   the viewer may see, like the listings
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const param = (name: string) => searchParams.get(name) || undefined; // "?x=" reads as absent
    const parsed = listQuerySchema.safeParse({
      status: param('status'),
      userId: param('userId'),
      limit: param('limit'),
      cursor: param('cursor'),
    });
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }
    const { status, userId, limit } = parsed.data;
    const cursor = parsed.data.cursor === undefined ? undefined : decodeCursor(parsed.data.cursor);
    if (cursor === null) {
      return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 });
    }

    const visible: Prisma.TradeListingWhereInput = {
      collectionItem: {
        ...(userId && { userId }),
        // only pins the viewer may see
        pin: visiblePinsWhere(session.user),
      },
    };
    const after: Prisma.TradeListingWhereInput | undefined = cursor && {
      OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
    };

    const [rows, grouped] = await Promise.all([
      prisma.tradeListing.findMany({
        where: { AND: [visible, ...(status ? [{ status: status as ListingStatus }] : []), ...(after ? [after] : [])] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1, // one more, to know whether there is a next page
        include: listingInclude,
      }),
      prisma.tradeListing.groupBy({ by: ['status'], where: visible, _count: { _all: true } }),
    ]);

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last ? encodeCursor(last) : null;
    const counts: Record<ListingStatus, number> = { LISTED: 0, PENDING: 0, TRADED: 0 };
    for (const g of grouped) counts[g.status] = g._count._all;

    return NextResponse.json({ listings: page.map(present), nextCursor, counts });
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
