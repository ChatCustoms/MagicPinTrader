import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createSetSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';

// GET /api/lookup/sets
// Each set with _count.pins (pins this viewer can see: no merged duplicates,
// no one else's pending pins) and ownedCount (how many of those the viewer owns)
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search');
    const visible = visiblePinsWhere(session.user);

    const [sets, totals, owned] = await Promise.all([
      prisma.set.findMany({
        where: search
          ? { name: { contains: search, mode: 'insensitive' } }
          : undefined,
        orderBy: [{ year: 'desc' }, { name: 'asc' }],
      }),
      prisma.pinOnSet.groupBy({ by: ['setId'], where: { pin: visible }, _count: { _all: true } }),
      prisma.pinOnSet.groupBy({
        by: ['setId'],
        where: { pin: { ...visible, collectionItems: { some: { userId: session.user.id, kind: 'OWNED' } } } },
        _count: { _all: true },
      }),
    ]);

    const totalOf = new Map(totals.map((t) => [t.setId, t._count._all]));
    const ownedOf = new Map(owned.map((o) => [o.setId, o._count._all]));
    return NextResponse.json(
      sets.map((set) => ({
        ...set,
        _count: { pins: totalOf.get(set.id) ?? 0 },
        ownedCount: ownedOf.get(set.id) ?? 0,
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

    const existing = await prisma.set.findUnique({
      where: { name: validated.data.name },
    });

    if (existing) {
      return NextResponse.json(existing);
    }

    const set = await prisma.set.create({
      data: validated.data,
    });

    return NextResponse.json(set, { status: 201 });
  } catch (error) {
    logError('Error creating set', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
