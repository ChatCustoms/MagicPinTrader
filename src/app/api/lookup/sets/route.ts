import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';
import { setFor, visibleSetsWhere } from '@/lib/set-access';

// Sets are created through POST /api/sets (Community Sets). This route only
// lists them; other methods get 405 Method Not Allowed.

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
      sets.map((set) => ({
        ...setFor(set, session.user),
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
