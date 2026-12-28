/**
 * POST /api/pins/[id]/report - report a pin to the moderators
 * Body: { reason, details? }. One report per user per pin: reporting again
 * updates it and reopens it.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { canSeePin } from '@/lib/pin-access';
import { lockPinToChange, lockedTransaction, requireActivePin } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';

const bodySchema = z.object({
  reason: z.enum(['DUPLICATE', 'WRONG_INFO', 'INAPPROPRIATE', 'SPAM', 'OTHER']),
  details: z.string().trim().max(1000).optional().nullable(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = await rateLimit('report-user', session.user.id, 20, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const { id } = await params;
    const pin = await prisma.pin.findUnique({
      where: { id },
      select: { status: true, createdById: true, duplicateOfId: true },
    });
    if (!pin || !canSeePin(pin, session.user)) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    requireActivePin(pin); // merged: 409, report the pin kept

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Choose a reason' }, { status: 400 });
    }
    const data = { reason: parsed.data.reason, details: parsed.data.details || null };

    // With the pin locked (FOR SHARE) and checked again: never filed on a pin
    // merged or deleted at the same moment
    const report = await lockedTransaction(async (tx) => {
      await lockPinToChange(tx, id, session.user);
      return tx.report.upsert({
        where: { pinId_reporterId: { pinId: id, reporterId: session.user.id } },
        create: { pinId: id, reporterId: session.user.id, ...data },
        update: { ...data, status: 'OPEN', resolvedById: null, resolvedAt: null, createdAt: new Date() },
        select: { reason: true, details: true, status: true, createdAt: true },
      });
    });
    return NextResponse.json({ report }, { status: 201 });
  } catch (error) {
    const locked = lockErrorResponse(error);
    if (locked) return locked;
    logError('Error reporting pin', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
