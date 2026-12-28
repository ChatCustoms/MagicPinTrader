/**
 * MY COLLECTION
 * =============
 * A collection item is one user's copy (OWNED) or wish (WISHLIST) of a
 * catalog pin. Items are private: every query here is scoped to the
 * signed-in user, and no other route ever returns another user's items.
 *
 * - GET  /api/collection?kind=OWNED|WISHLIST&search=&setId=&page=&limit=
 * - POST /api/collection   { pinId, kind?, quantity?, condition?, notes?, ... }
 */
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { addToCollectionSchema } from '@/lib/validations';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { RetryAttach, TRY_AGAIN, isLockConflict, lockPinsForCollecting, lockedTransaction, retryTransaction } from '@/lib/pin-lock';
import { pinFor } from '@/lib/pin-response';
import { visibleSetsWhere } from '@/lib/set-access';
import { logError } from '@/lib/log';

const listQuery = z.object({
  kind: z.enum(['OWNED', 'WISHLIST']).catch('OWNED'),
  search: z.string().max(200).optional(),
  setId: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).catch(24),
});

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sp = new URL(req.url).searchParams;
    const q = listQuery.parse({
      kind: sp.get('kind') ?? undefined,
      search: sp.get('search') || undefined,
      setId: sp.get('setId') || undefined,
      page: sp.get('page') ?? undefined,
      limit: sp.get('limit') ?? undefined,
    });

    const where: Prisma.CollectionItemWhereInput = {
      userId: session.user.id,
      kind: q.kind,
      ...((q.search || q.setId) && {
        pin: {
          ...(q.search && { title: { contains: q.search, mode: 'insensitive' } }),
          ...(q.setId && { sets: { some: { setId: q.setId } } }),
        },
      }),
    };

    const [total, items] = await Promise.all([
      prisma.collectionItem.count({ where }),
      prisma.collectionItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          pin: {
            include: {
              photos: { take: 1, orderBy: { createdAt: 'asc' } },
              franchise: true,
              sets: { where: { set: visibleSetsWhere(session.user) }, select: { setId: true } },
            },
          },
          tradeListings: { where: { status: { in: ['LISTED', 'PENDING'] } } },
        },
      }),
    ]);

    return NextResponse.json({
      items: items.map(({ pin, ...item }) => ({ ...item, pin: pinFor(pin, session.user) })),
      pagination: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
    });
  } catch (error) {
    logError('Error fetching collection', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const validated = addToCollectionSchema.safeParse(await req.json());
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const data = validated.data;

    if (data.photoUrl && !isOwnCloudinaryUrl(data.photoUrl, session.user.id)) {
      return NextResponse.json({ error: 'Invalid photo URL' }, { status: 400 });
    }

    // Read, lock the pin (and the pin it was merged into, if any), verify:
    // never added to a merged pin. One merged into an approved pin while
    // both were approved is added as the kept pin (mergedFrom says so).
    const outcome = await retryTransaction(2, (e) => e instanceof RetryAttach, (attempt) =>
      lockedTransaction(async (tx) => {
        const pinId = (await lockPinsForCollecting(tx, session.user, [data.pinId], attempt === 2)).get(data.pinId);
        if (!pinId) return null;
        const created = await tx.collectionItem.create({
          data: {
            userId: session.user.id,
            pinId,
            kind: data.kind,
            quantity: data.quantity,
            condition: data.condition ?? null,
            notes: data.notes || null,
            photoUrl: data.photoUrl || null,
            source: data.source || null,
            location: data.location || null,
            acquiredAt: data.acquiredAt ? new Date(data.acquiredAt) : null,
            pricePaid: data.pricePaid ?? null,
          },
        });
        return { created, mergedFrom: pinId !== data.pinId ? data.pinId : undefined };
      })
    );
    if (!outcome) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    const item = { ...outcome.created, ...(outcome.mergedFrom && { mergedFrom: outcome.mergedFrom }) };

    return NextResponse.json(item, { status: 201 });
  } catch (error) {
    // One OWNED and one WISHLIST item per pin; quantity counts duplicates
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json(
        { error: 'This pin is already in your collection' },
        { status: 409 }
      );
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error adding to collection', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
