/**
 * POST /api/sets/[id]/corrections  { message, name, year, notes?, category?, coverPinId?, pinIds[] }
 * Suggest a fix to a published set: the set form's fields as they should
 * be, and what was wrong. A moderator reviews it (/api/corrections).
 * One waiting suggestion per person per set.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { correctionMessageSchema, setSubmissionSchema } from '@/lib/validations';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';
import { SetSubmissionError, approvedNameTaken, isUniqueViolation, setFields } from '@/lib/set-submission';
import { changedFields, snapshotOf, type SetSnapshot } from '@/lib/set-history';
import { checkPublicPins } from '@/lib/set-corrections';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;

    const set = await prisma.set.findUnique({ where: { id }, select: { status: true } });
    if (!set || set.status !== 'APPROVED') {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }

    const body = await req.json().catch(() => null);
    const fields = setSubmissionSchema.safeParse(body);
    const why = correctionMessageSchema.safeParse(body);
    if (!fields.success || !why.success) {
      const issue = (!fields.success ? fields.error : why.error!).issues[0];
      return NextResponse.json({ error: issue?.message ?? 'Validation failed' }, { status: 400 });
    }

    const limited = await rateLimit('set-correction-user', session.user.id, 20, 24 * 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    // Fixes are about the set's public pins; pins still waiting for review stay as they are
    const base = (await snapshotOf(id, prisma, { publicOnly: true }))!;
    const proposed: SetSnapshot = { ...setFields(fields.data), pinIds: fields.data.pinIds };
    if (changedFields(base, proposed).length === 0) {
      return NextResponse.json({ error: 'Nothing was changed. Edit the set the way it should be, then send.' }, { status: 400 });
    }
    if (proposed.name !== base.name && (await approvedNameTaken(proposed.name, id))) {
      return NextResponse.json({ error: 'There is already a published set with this name.' }, { status: 409 });
    }
    await checkPublicPins(proposed.pinIds);

    const correction = await prisma.setCorrection.create({
      data: {
        setId: id,
        createdById: session.user.id,
        message: why.data.message,
        base: { ...base },
        proposed: { ...proposed },
      },
      select: { id: true, status: true },
    });
    return NextResponse.json(correction, { status: 201 });
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: 'You already have a suggestion waiting for this set. Withdraw it on the set page to send a new one.' },
        { status: 409 }
      );
    }
    logError('Error suggesting a set fix', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
