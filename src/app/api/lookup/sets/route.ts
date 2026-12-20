import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createSetSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { isStaff, visiblePinsWhere } from '@/lib/pin-access';
import { canSeeModeration, visibleSetsWhere } from '@/lib/set-access';

// GET /api/lookup/sets
// The sets this viewer may see (approved ones, plus their own submissions;
// staff see every set that isn't archived).
// Each set with _count.pins (pins this viewer can see: no merged duplicates,
// no one else's pending pins), ownedCount (how many of those the viewer owns),
// wishlistCount (how many more are on the viewer's wishlist)
// and inMySets (whether the viewer keeps track of it: /api/sets/[id]/mine)
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search');
    const visible = visiblePinsWhere(session.user);

    const [sets, totals, owned, wished, mine] = await Promise.all([
      prisma.set.findMany({
        where: {
          AND: [
            visibleSetsWhere(session.user),
            ...(search ? [{ name: { contains: search, mode: 'insensitive' as const } }] : []),
          ],
        },
        orderBy: [{ year: 'desc' }, { name: 'asc' }],
      }),
      prisma.pinOnSet.groupBy({ by: ['setId'], where: { pin: visible }, _count: { _all: true } }),
      prisma.pinOnSet.groupBy({
        by: ['setId'],
        where: { pin: { ...visible, collectionItems: { some: { userId: session.user.id, kind: 'OWNED' } } } },
        _count: { _all: true },
      }),
      // wanted: on the wishlist and not owned
      prisma.pinOnSet.groupBy({
        by: ['setId'],
        where: {
          pin: {
            AND: [
              visible,
              { collectionItems: { some: { userId: session.user.id, kind: 'WISHLIST' } } },
              { collectionItems: { none: { userId: session.user.id, kind: 'OWNED' } } },
            ],
          },
        },
        _count: { _all: true },
      }),
      prisma.userSet.findMany({ where: { userId: session.user.id }, select: { setId: true } }),
    ]);
    const mySets = new Set(mine.map((m) => m.setId));

    const totalOf = new Map(totals.map((t) => [t.setId, t._count._all]));
    const ownedOf = new Map(owned.map((o) => [o.setId, o._count._all]));
    const wishedOf = new Map(wished.map((w) => [w.setId, w._count._all]));
    return NextResponse.json(
      sets.map(({ moderationNotes, moderatedById, moderatedAt, ...set }) => ({
        ...set,
        ...(canSeeModeration(set, session.user) && { moderationNotes, moderatedById, moderatedAt }),
        _count: { pins: totalOf.get(set.id) ?? 0 },
        ownedCount: ownedOf.get(set.id) ?? 0,
        wishlistCount: wishedOf.get(set.id) ?? 0,
        inMySets: mySets.has(set.id),
      }))
    );
  } catch (error) {
    logError('Error fetching sets', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/lookup/sets
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createSetSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    // An approved set with this name already exists: use it (names of
    // approved sets are unique, ignoring case)
    const existing = await prisma.set.findFirst({
      where: { status: 'APPROVED', name: { equals: validated.data.name, mode: 'insensitive' } },
    });

    if (existing) {
      return NextResponse.json(existing);
    }

    // Sets from staff are approved straight away; anyone else's wait for
    // moderation and stay visible only to them and staff until then
    const staff = isStaff(session.user);
    const set = await prisma.set.create({
      data: {
        ...validated.data,
        createdById: session.user.id,
        status: staff ? 'APPROVED' : 'PENDING',
        ...(staff && { moderatedById: session.user.id, moderatedAt: new Date() }),
      },
    });

    return NextResponse.json(set, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'A set with this name already exists' }, { status: 409 });
    }
    logError('Error creating set', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
