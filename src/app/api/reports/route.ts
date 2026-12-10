/**
 * Reports queue (staff only)
 *   GET   /api/reports              open reports, grouped by pin
 *   PATCH /api/reports  { pinId, action: 'RESOLVE' | 'DISMISS' }
 *                                   closes every open report on that pin
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const reports = await prisma.report.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: {
        id: true,
        reason: true,
        details: true,
        createdAt: true,
        reporter: { select: { id: true, name: true } },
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
    });

    // Group by pin, oldest report first
    const groups = new Map<string, { pin: (typeof reports)[number]['pin']; reports: Omit<(typeof reports)[number], 'pin'>[] }>();
    for (const { pin, ...report } of reports) {
      const g = groups.get(pin.id) ?? { pin, reports: [] };
      g.reports.push(report);
      groups.set(pin.id, g);
    }
    return NextResponse.json({ groups: [...groups.values()] });
  } catch (error) {
    logError('Error listing reports', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const patchSchema = z.object({
  pinId: z.string().min(1).max(100),
  action: z.enum(['RESOLVE', 'DISMISS']),
});

export async function PATCH(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    const { pinId, action } = parsed.data;
    const { count } = await prisma.report.updateMany({
      where: { pinId, status: 'OPEN' },
      data: {
        status: action === 'RESOLVE' ? 'RESOLVED' : 'DISMISSED',
        resolvedById: session.user.id,
        resolvedAt: new Date(),
      },
    });
    return NextResponse.json({ closed: count });
  } catch (error) {
    logError('Error closing reports', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
