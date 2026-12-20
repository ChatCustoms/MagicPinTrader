/**
 * GET /api/corrections?status=PENDING  (staff only)
 * Suggested fixes, oldest waiting first (decided ones newest first), each
 * with what accepting it would change in the set as it is now, the pins it
 * adds or removes, and the fields where the set has changed since.
 */
import { NextRequest, NextResponse } from 'next/server';
import type { CorrectionStatus } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaff } from '@/lib/pin-access';
import { describe, snapshotOf } from '@/lib/set-history';
import { asSnapshot, mergeCorrection } from '@/lib/set-corrections';
import { logError } from '@/lib/log';

const STATUSES: CorrectionStatus[] = ['PENDING', 'ACCEPTED', 'REJECTED'];

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }
    const status = STATUSES.find((s) => s === (new URL(req.url).searchParams.get('status') ?? 'PENDING'));
    if (!status) return NextResponse.json({ error: 'Unknown status' }, { status: 400 });

    const [rows, grouped] = await Promise.all([
      prisma.setCorrection.findMany({
        where: { status },
        orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
        take: 50,
        include: {
          set: { select: { id: true, name: true, status: true } },
          createdBy: { select: { name: true } },
          reviewedBy: { select: { name: true } },
        },
      }),
      prisma.setCorrection.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);

    const corrections = await Promise.all(
      rows.map(async (c) => {
        const base = asSnapshot(c.base);
        const proposed = asSnapshot(c.proposed);
        const current = (await snapshotOf(c.setId, prisma, { publicOnly: true }))!;
        // Waiting: what accepting would do now. Decided: what was suggested.
        const from = status === 'PENDING' ? current : base;
        const { result, overridden } = mergeCorrection(base, proposed, current);
        const to = status === 'PENDING' ? result : proposed;
        const added = to.pinIds.filter((id) => !from.pinIds.includes(id));
        const removed = from.pinIds.filter((id) => !to.pinIds.includes(id));
        const pins = await prisma.pin.findMany({
          where: { id: { in: [...added, ...removed] } },
          select: { id: true, title: true, status: true, duplicateOfId: true, photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true } } },
        });
        const pinInfo = (id: string) => {
          const p = pins.find((x) => x.id === id);
          return { id, title: p?.title ?? 'Deleted pin', photoUrl: p?.photos[0]?.url ?? null, public: p?.status === 'APPROVED' && !p.duplicateOfId };
        };
        return {
          id: c.id,
          status: c.status,
          message: c.message,
          createdAt: c.createdAt,
          reviewedAt: c.reviewedAt,
          reviewNotes: c.reviewNotes,
          suggester: c.createdBy?.name ?? null,
          reviewer: c.reviewedBy?.name ?? null,
          set: c.set,
          changes: await describe(from, to),
          added: added.map(pinInfo),
          removed: removed.map(pinInfo),
          overridden: status === 'PENDING' ? overridden : [],
        };
      })
    );

    const counts = Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]));
    return NextResponse.json({ counts, corrections });
  } catch (error) {
    logError('Error loading set fixes', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
