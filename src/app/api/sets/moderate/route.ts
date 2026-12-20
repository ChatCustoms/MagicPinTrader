/**
 * GET /api/sets/moderate?status=PENDING  (staff only)
 * The sets in one moderation state, with what a moderator needs to decide:
 * contributor, pins (a preview, and how many aren't approved pins yet), and
 * possible duplicates. Also how many sets are in each state.
 * The pending queue is oldest first; the other lists newest first.
 */
import { NextRequest, NextResponse } from 'next/server';
import type { SetStatus } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaff } from '@/lib/pin-access';
import { findSetMatches } from '@/lib/set-duplicates';
import { logError } from '@/lib/log';

const STATUSES: SetStatus[] = ['PENDING', 'NEEDS_REVISION', 'REJECTED', 'APPROVED', 'ARCHIVED'];
const LIMIT = 100;

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }

    const param = new URL(req.url).searchParams.get('status') ?? 'PENDING';
    const status = STATUSES.find((s) => s === param);
    if (!status) {
      return NextResponse.json({ error: 'Unknown status' }, { status: 400 });
    }

    const [sets, grouped] = await Promise.all([
      prisma.set.findMany({
        where: { status },
        orderBy: { updatedAt: status === 'PENDING' ? 'asc' : 'desc' },
        take: LIMIT,
        include: {
          createdBy: { select: { name: true } },
          moderatedBy: { select: { name: true } },
          pins: {
            orderBy: { position: 'asc' },
            select: {
              pin: {
                select: {
                  id: true,
                  title: true,
                  status: true,
                  duplicateOfId: true,
                  photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true } },
                },
              },
            },
          },
        },
      }),
      prisma.set.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);

    const matches = await findSetMatches(sets.map((s) => ({ id: s.id, name: s.name, pinIds: s.pins.map((p) => p.pin.id) })));
    const counts = Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]));

    return NextResponse.json({
      counts,
      sets: sets.map(({ pins, createdBy, moderatedBy, ...set }) => ({
        ...set,
        contributor: createdBy?.name ?? null,
        moderator: moderatedBy?.name ?? null,
        pinCount: pins.length,
        // In the set but not (yet) approved pins: hidden from other collectors
        notApprovedPins: pins.filter((p) => p.pin.status !== 'APPROVED' || p.pin.duplicateOfId).length,
        preview: pins.slice(0, 8).map(({ pin }) => ({ id: pin.id, title: pin.title, status: pin.status, photoUrl: pin.photos[0]?.url ?? null })),
        matches: matches.get(set.id) ?? [],
      })),
    });
  } catch (error) {
    logError('Error loading the set queue', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
