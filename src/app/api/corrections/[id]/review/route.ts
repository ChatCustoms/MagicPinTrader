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
import { RetryAttach, TRY_AGAIN, isLockConflict, lockPins, lockSets, lockUsers, lockedTransaction, retryTransaction, type Tx } from '@/lib/pin-lock';

const TAKEN = 'Another published set already has the suggested name.';

// The reviewer's own user row (FOR KEY SHARE), before the correction that
// will point at them is written; gone means their account was just deleted
async function lockReviewer(tx: Tx, reviewerId: string) {
  if ((await lockUsers(tx, [reviewerId], 'key share')).length === 0) {
    throw new SetSubmissionError('Your account no longer exists', 401);
  }
}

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
      const count = await lockedTransaction(async (tx) => {
        await lockReviewer(tx, session.user.id); // user (level 4) before the correction (level 6)
        return (await tx.setCorrection.updateMany({ where: { id, status: 'PENDING' }, data: decided })).count;
      });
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

    // Locks in the order in pin-lock.ts: the pins the set has and gets (and
    // both covers), then the set, then the reviewer, and only then the
    // correction. (Taking them the other way round could deadlock with an
    // account deletion, which locks pins, then sets, then the user.) The fix
    // is then worked out again on the set as it is now, and checked again;
    // if the set's pins changed between reading and locking, start again once.
    await retryTransaction(2, (e) => e instanceof RetryAttach, (attempt) => lockedTransaction(async (tx) => {
      const [links, setNow] = await Promise.all([
        tx.pinOnSet.findMany({ where: { setId: correction.setId }, select: { pinId: true } }),
        tx.set.findUnique({ where: { id: correction.setId }, select: { coverPinId: true } }),
      ]);
      const touched = [...links.map((l) => l.pinId), ...result.pinIds, ...waiting, setNow?.coverPinId, result.coverPinId];
      const locked = new Set(
        (await lockPins(tx, touched.filter((pid): pid is string => Boolean(pid)), 'share')).map((p) => p.id)
      );
      await lockSets(tx, [correction.setId], 'update');
      await lockReviewer(tx, session.user.id);

      const setLocked = await tx.set.findUnique({ where: { id: correction.setId }, select: { status: true } });
      if (setLocked?.status !== 'APPROVED') {
        throw new SetSubmissionError('The set is no longer published, so the fix can’t be applied. Decline it instead.', 409);
      }
      const currentNow = (await snapshotOf(correction.setId, tx, { publicOnly: true }))!;
      const { result: resultNow } = mergeCorrection(asSnapshot(correction.base), asSnapshot(correction.proposed), currentNow);
      const allNow = (await snapshotOf(correction.setId, tx))!;
      const waitingNow = allNow.pinIds.filter((pid) => !currentNow.pinIds.includes(pid) && !resultNow.pinIds.includes(pid));
      const needed = [...allNow.pinIds, ...resultNow.pinIds, allNow.coverPinId, resultNow.coverPinId];
      if (needed.some((pid) => pid && !locked.has(pid))) {
        if (attempt === 2) throw new SetSubmissionError(TRY_AGAIN, 409);
        throw new RetryAttach();
      }
      if (resultNow.pinIds.length === 0) throw new SetSubmissionError('The set would have no pins left.', 400);
      await checkPublicPins(resultNow.pinIds, tx);
      const details = await describe(currentNow, resultNow, tx);

      const { count } = await tx.setCorrection.updateMany({ where: { id, status: 'PENDING' }, data: decided });
      if (count === 0) throw new SetSubmissionError('This suggestion was already decided.', 409);
      await tx.pinOnSet.deleteMany({ where: { setId: correction.setId } });
      await tx.set.update({
        where: { id: correction.setId },
        data: {
          name: resultNow.name,
          year: resultNow.year,
          category: resultNow.category,
          notes: resultNow.notes,
          coverPinId: resultNow.coverPinId,
          pins: { create: pinLinks([...resultNow.pinIds, ...waitingNow]) },
        },
      });
      await recordChange(tx, { setId: correction.setId, actorId: session.user.id, kind: 'CORRECTION_ACCEPTED', details, correctionId: id });
    }));
    return NextResponse.json({ id, status: 'ACCEPTED' });
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: TAKEN }, { status: 409 });
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error reviewing a set fix', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
