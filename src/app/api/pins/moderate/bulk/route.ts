import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { isUnnamedPin } from '@/lib/unnamed-pin';

const bulkModerateSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  pins: z
    .array(
      z.object({
        pinId: z.string().min(1),
        title: z.string().trim().min(1).max(200).optional(), // name for an unnamed pin
        notes: z.string().optional(),
      })
    )
    .min(1)
    .max(100),
});

// POST /api/pins/moderate/bulk - Approve or reject many pending pins (staff only)
//
// Only pins still waiting are changed. Returns what happened to each one:
// `done`, `unnamed` (can't be approved without a name) and `notPending`
// (already handled by someone else, merged or deleted).
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }

    const validated = bulkModerateSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const { action } = validated.data;

    // A pin listed twice counts once
    const requested = new Map(validated.data.pins.map((p) => [p.pinId, p]));

    const waiting = await prisma.pin.findMany({
      where: { id: { in: [...requested.keys()] }, status: 'PENDING', duplicateOfId: null },
      select: { id: true, title: true },
    });

    const unnamed: string[] = [];
    const plain: string[] = []; // same change for all: one query
    const custom: { id: string; title?: string; notes?: string }[] = [];
    for (const pin of waiting) {
      const { title, notes } = requested.get(pin.id)!;
      if (action === 'APPROVE' && isUnnamedPin(title ?? pin.title)) unnamed.push(pin.id);
      else if (title || notes) custom.push({ id: pin.id, title, notes });
      else plain.push(pin.id);
    }

    const decision = {
      status: action === 'APPROVE' ? ('APPROVED' as const) : ('REJECTED' as const),
      moderatedById: session.user.id,
      moderatedAt: new Date(),
    };
    // Checked again in the update itself, in case another moderator just acted
    const stillWaiting = { status: 'PENDING' as const, duplicateOfId: null };

    const results = await prisma.$transaction([
      prisma.pin.updateManyAndReturn({
        where: { id: { in: plain }, ...stillWaiting },
        data: { ...decision, moderationNotes: null },
        select: { id: true },
      }),
      ...custom.map((c) =>
        prisma.pin.updateManyAndReturn({
          where: { id: c.id, ...stillWaiting },
          data: { ...decision, ...(c.title && { title: c.title }), moderationNotes: c.notes || null },
          select: { id: true },
        })
      ),
    ]);

    const done = results.flat().map((p) => p.id);
    const accounted = new Set([...done, ...unnamed]);
    const notPending = [...requested.keys()].filter((id) => !accounted.has(id));

    return NextResponse.json({ done, unnamed, notPending });
  } catch (error) {
    logError('Error moderating pins in bulk', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
