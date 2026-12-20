/**
 * POST /api/corrections/[id]/review  { action: ACCEPT | REJECT, notes? }  (staff only)
 * ACCEPT applies the fields the suggester changed to the set as it is now
 * (see src/lib/set-corrections.ts) and records it in the set's history,
 * crediting the suggester. The set must still be published, its pins
 * approved, and its name free. REJECT keeps the set as it is; the notes
 * are shown to the suggester.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaff } from '@/lib/pin-access';
import { correctionReviewSchema } from '@/lib/validations';
import { approvedNameTaken, isUniqueViolation, pinLinks, SetSubmissionError } from '@/lib/set-submission';
import { describe, recordChange, snapshotOf } from '@/lib/set-history';
import { asSnapshot, checkPublicPins, mergeCorrection } from '@/lib/set-corrections';
import { logError } from '@/lib/log';

const TAKEN = 'Another published set already has the suggested name.';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden - Moderator access required' }, { status: 403 });
    }
    const { id } = await context.params;
    const validated = correctionReviewSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json({ error: validated.error.issues[0]?.message ?? 'Validation failed' }, { status: 400 });
    }
    const { action, notes } = validated.data;

    const correction = await prisma.setCorrection.findUnique({ where: { id }, include: { set: { select: { status: true } } } });
    if (!correction) return NextResponse.json({ error: 'Suggestion not found' }, { status: 404 });
    if (correction.status !== 'PENDING') {
      return NextResponse.json({ error: 'This suggestion was already decided.' }, { status: 409 });
    }
    const decided = { status: action === 'ACCEPT' ? ('ACCEPTED' as const) : ('REJECTED' as const), reviewedById: session.user.id, reviewedAt: new Date(), reviewNotes: notes || null };

    if (action === 'REJECT') {
      const { count } = await prisma.setCorrection.updateMany({ where: { id, status: 'PENDING' }, data: decided });
      if (count === 0) return NextResponse.json({ error: 'This suggestion was already decided.' }, { status: 409 });
      return NextResponse.json({ id, status: 'REJECTED' });
    }

    if (correction.set.status !== 'APPROVED') {
      return NextResponse.json({ error: 'The set is no longer published, so the fix can’t be applied. Decline it instead.' }, { status: 409 });
    }
    const current = (await snapshotOf(correction.setId, prisma, { publicOnly: true }))!;
    const { result } = mergeCorrection(asSnapshot(correction.base), asSnapshot(correction.proposed), current);
    // Pins in the set that aren't public (waiting for review) stay, after the public ones
    const all = (await snapshotOf(correction.setId))!;
    const waiting = all.pinIds.filter((pid) => !current.pinIds.includes(pid) && !result.pinIds.includes(pid));
    if (result.pinIds.length === 0) {
      return NextResponse.json({ error: 'The set would have no pins left.' }, { status: 400 });
    }
    await checkPublicPins(result.pinIds);
    if (result.name !== current.name && (await approvedNameTaken(result.name, correction.setId))) {
      return NextResponse.json({ error: TAKEN }, { status: 409 });
    }
    const details = await describe(current, result);

    await prisma.$transaction(async (tx) => {
      const { count } = await tx.setCorrection.updateMany({ where: { id, status: 'PENDING' }, data: decided });
      if (count === 0) throw new SetSubmissionError('This suggestion was already decided.', 409);
      await tx.pinOnSet.deleteMany({ where: { setId: correction.setId } });
      await tx.set.update({
        where: { id: correction.setId },
        data: {
          name: result.name,
          year: result.year,
          category: result.category,
          notes: result.notes,
          coverPinId: result.coverPinId,
          pins: { create: pinLinks([...result.pinIds, ...waiting]) },
        },
      });
      await recordChange(tx, { setId: correction.setId, actorId: session.user.id, kind: 'CORRECTION_ACCEPTED', details, correctionId: id });
    });
    return NextResponse.json({ id, status: 'ACCEPTED' });
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: TAKEN }, { status: 409 });
    }
    logError('Error reviewing a set fix', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
