// Deleting an account (src/lib/delete-user.ts) while other things happen to
// the same user and pins: new collection items, new pins and sets, merges,
// trade messages. The deletion locks every connected pin and set, then the
// user row, then looks again; anything that appeared in between makes it
// start over in a new transaction (at most 3 attempts, then 409).
// Every test checks the rows left in the database.
import { randomUUID } from 'crypto';
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { deleteUserAccount } from '@/lib/delete-user';
import { mergePins } from '@/lib/merge-pins';
import { addMessage } from '@/lib/trade-offers';
import { POST as suggest } from '@/app/api/sets/[id]/corrections/route';
import { POST as review } from '@/app/api/corrections/[id]/review/route';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';
import { ascending, failWritesWhere, holdLock, lockPinRows, nowait, settle, waitForWaiters } from './helpers/locks';

const admin = await makeUser('ADMIN');
const staff = await makeUser('MODERATOR');
const curator = await makeUser(); // submits the pins nobody is deleting

const exists = async (id: string) => (await prisma.user.count({ where: { id } })) === 1;
const itemsOfUser = (userId: string) => prisma.collectionItem.findMany({ where: { userId } });

// Runs the deletion, recording which attempts reached the user-row lock
function startDeletion(userId: string) {
  const attempts: number[] = [];
  const result = settle(deleteUserAccount(userId, admin.id, { beforeUserLock: async (n) => void attempts.push(n) }));
  return { attempts, result };
}

describe('deleting an account while things are added to it', () => {
  it('waits for a collection item being added to an unconnected pin, then starts again with it', async () => {
    const user = await makeUser();
    const q = await makePin(curator.id);
    const p = await makePin(curator.id);
    await give(user.id, q.id);

    // The item on p is added in a transaction that has not committed yet
    const commitItem = await holdLock(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Pin" WHERE id = ${p.id} FOR SHARE`;
      await tx.collectionItem.create({ data: { userId: user.id, pinId: p.id, kind: 'OWNED' } });
    });
    const deletion = startDeletion(user.id);
    await waitForWaiters(1); // on the user row: the uncommitted item points at it

    // It holds its connected pin, and never touched p
    expect(await nowait(Prisma.sql`SELECT id FROM "Pin" WHERE id = ${q.id} FOR UPDATE NOWAIT`)).toBe('locked');
    expect(await nowait(Prisma.sql`SELECT id FROM "Pin" WHERE id = ${p.id} FOR SHARE NOWAIT`)).toBe('free');

    await commitItem();
    expect((await deletion.result).ok).toBe(true);
    expect(deletion.attempts).toEqual([1, 2]); // p was found after locking, so it started again
    expect(await exists(user.id)).toBe(false);
    expect(await itemsOfUser(user.id)).toHaveLength(0);
    expect(await prisma.pin.count({ where: { id: { in: [p.id, q.id] } } })).toBe(2);
  });

  it('includes a pin the user submits while being deleted (and removes it)', async () => {
    const user = await makeUser();
    const q = await makePin(curator.id);
    await give(user.id, q.id);

    const release = await lockPinRows([q.id]);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1); // its pin lock is waiting on q
    const submitted = await makePin(user.id, 'PENDING');
    await release();

    expect((await deletion.result).ok).toBe(true);
    expect(deletion.attempts).toEqual([1, 2]);
    expect(await prisma.pin.findUnique({ where: { id: submitted.id } })).toBeNull();
    expect(await exists(user.id)).toBe(false);
  });

  it('includes a set the user submits while being deleted (and removes it)', async () => {
    const user = await makeUser();
    const q = await makePin(curator.id);
    const r = await makePin(curator.id); // in the new set; not locked by anyone
    await give(user.id, q.id);

    const release = await lockPinRows([q.id]);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1);
    const set = await makeSet({ status: 'PENDING', createdById: user.id, pinIds: [r.id] });
    await release();

    expect((await deletion.result).ok).toBe(true);
    expect(deletion.attempts).toEqual([1, 2]);
    expect(await prisma.set.findUnique({ where: { id: set.id } })).toBeNull();
    expect(await prisma.pin.count({ where: { id: { in: [q.id, r.id] } } })).toBe(2);
  });

  it('gives up with 409 after three attempts, leaving the account as it was', async () => {
    const user = await makeUser();
    const q = await makePin(curator.id);
    const own = await makePin(user.id, 'PENDING');
    await give(user.id, q.id);
    const added: string[] = [];

    const result = await settle(
      deleteUserAccount(user.id, admin.id, {
        // Something new appears after the locks, every time
        beforeUserLock: async () => void added.push((await makePin(user.id, 'PENDING')).id),
      })
    );

    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(added).toHaveLength(3);
    expect(await exists(user.id)).toBe(true);
    expect((await itemsOfUser(user.id)).map((i) => i.pinId)).toEqual([q.id]);
    expect(await prisma.pin.count({ where: { id: { in: [own.id, ...added] }, createdById: user.id } })).toBe(4);
  });
});

describe('deleting an account while a merge runs', () => {
  it('a pin that becomes connected during the deletion and is being merged: no deadlock', async () => {
    const user = await makeUser();
    const made = [await makePin(curator.id), await makePin(curator.id)];
    const [p, q] = await ascending('Pin', made.map((m) => m.id)); // p < q: the merge locks p, then waits for q
    await give(user.id, q);

    const release = await lockPinRows([q]);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1); // the deletion's pin lock waits on q (p is not connected yet)
    await give(user.id, p); // now it is
    const merging = settle(mergePins(p, q, staff.id));
    await waitForWaiters(2); // the merge holds p and waits on q
    await release();
    const [deleted, merged] = await Promise.all([deletion.result, merging]);

    expect(deleted.ok).toBe(true);
    expect(merged.ok).toBe(true);
    expect(await exists(user.id)).toBe(false);
    expect(await itemsOfUser(user.id)).toHaveLength(0);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: p } })).duplicateOfId).toBe(q);
  });

  it('a merge into a pin the deletion removes: the merge waits, then finds it gone', async () => {
    const user = await makeUser();
    const removed = await makePin(user.id, 'PENDING'); // theirs, not approved, nobody else has it
    const dup = await makePin(user.id, 'PENDING');
    const release = await lockPinRows([removed.id, dup.id]);
    const deletion = startDeletion(user.id);
    const merging = settle(mergePins(dup.id, removed.id, staff.id));
    await waitForWaiters(2);
    await release();
    const [deleted, merged] = await Promise.all([deletion.result, merging]);

    expect(deleted.ok).toBe(true);
    // Merged first (same submitter, both pending) and then deleted with the
    // account, or refused because the pins were already gone
    if (!merged.ok) expect(merged.status).toBe(404);
    expect(await prisma.pin.count({ where: { id: { in: [removed.id, dup.id] } } })).toBe(0);
  });
});

describe('deleting an account while its owner sends a trade message', () => {
  async function offerFrom(user: { id: string }) {
    const other = await makeUser();
    return prisma.tradeOffer.create({ data: { fromUserId: user.id, toUserId: other.id } });
  }

  it('message after the deletion has the user row: the message waits, then is refused', async () => {
    const user = await makeUser();
    const offer = await offerFrom(user);
    // Holding one of their reset tokens stops the deletion after it has
    // locked the user row and before it deletes anything
    const token = await prisma.passwordResetToken.create({
      data: { email: user.email, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "PasswordResetToken" WHERE id = ${token.id} FOR UPDATE`);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1); // the deletion, on the token (it holds the user row)
    const sending = settle(addMessage(user.id, offer.id, 'still there?'));
    await waitForWaiters(2); // the message, on the user row, holding nothing of the offer
    await release();
    const [deleted, sent] = await Promise.all([deletion.result, sending]);

    expect(deleted.ok).toBe(true);
    expect(sent).toMatchObject({ ok: false, status: 401 });
    expect(await prisma.tradeOffer.count({ where: { id: offer.id } })).toBe(0);
    expect(await prisma.tradeMessage.count({ where: { offerId: offer.id } })).toBe(0);
  });

  it('message before the deletion reaches the user row: the deletion waits, then removes it too', async () => {
    const user = await makeUser();
    const offer = await offerFrom(user);
    // Holding the offer row stops the message after it has locked the user row
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "TradeOffer" WHERE id = ${offer.id} FOR UPDATE`);
    const sending = settle(addMessage(user.id, offer.id, 'hello'));
    await waitForWaiters(1); // the message, on the offer (it holds the user row)
    const deletion = startDeletion(user.id);
    await waitForWaiters(2); // the deletion, on the user row
    await release();
    const [sent, deleted] = await Promise.all([sending, deletion.result]);

    expect(sent.ok).toBe(true);
    expect(deleted.ok).toBe(true);
    expect(await exists(user.id)).toBe(false);
    expect(await prisma.tradeOffer.count({ where: { id: offer.id } })).toBe(0);
    expect(await prisma.tradeMessage.count({ where: { offerId: offer.id } })).toBe(0);
  });
});

describe('deleting an account while a set fix is reviewed', () => {
  const why = 'The back of the card lists another pin in this set.';
  const decide = (id: string, action: 'ACCEPT' | 'REJECT') =>
    review(request(`/api/corrections/${id}/review`, { method: 'POST', body: { action } }), params(id));

  // A published set with these pins, and a suggestion (by `by`) to add `extra`
  async function suggestion(createdById: string | null, pinIds: string[], extra: string, by: { id: string; role: 'USER' | 'MODERATOR' | 'ADMIN'; name: string }) {
    const set = await makeSet({ status: 'APPROVED', createdById, pinIds });
    await prisma.set.update({ where: { id: set.id }, data: { year: 2020 } });
    signInAs(by);
    const res = await suggest(
      request(`/api/sets/${set.id}/corrections`, { method: 'POST', body: { message: why, name: set.name, year: 2020, pinIds: [...pinIds, extra] } }),
      params(set.id)
    );
    expect(res.status).toBe(201);
    return { set, correctionId: (await res.json()).id as string };
  }

  it('someone else reviews a fix to the leaving user\'s set: no deadlock, both happen', async () => {
    const user = await makeUser();
    const p = await makePin(user.id); // theirs: the deletion locks it
    const q = await makePin(curator.id);
    const { set, correctionId } = await suggestion(user.id, [p.id], q.id, await makeUser());

    // The deletion gets p, then waits for the set; the review then waits for p
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "Set" WHERE id = ${set.id} FOR UPDATE`);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1);
    signInAs(staff);
    const reviewing = decide(correctionId, 'ACCEPT');
    await waitForWaiters(2);
    await release();
    const [deleted, reviewed] = await Promise.all([deletion.result, reviewing]);

    expect(deleted.ok).toBe(true);
    expect(reviewed.status).toBe(200);
    expect(await prisma.setCorrection.findUniqueOrThrow({ where: { id: correctionId } })).toMatchObject({ status: 'ACCEPTED' });
    const after = await prisma.set.findUniqueOrThrow({ where: { id: set.id }, include: { pins: { orderBy: { position: 'asc' } } } });
    expect(after.createdById).toBeNull();
    expect(after.pins.map((l) => l.pinId)).toEqual([p.id, q.id]);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: p.id } })).createdById).toBe(admin.id);
  });

  it('the leaving user reviews their own fix: the review waits, then is refused', async () => {
    const user = await makeUser('MODERATOR');
    const [a, b] = [await makePin(curator.id), await makePin(curator.id)];
    const { set, correctionId } = await suggestion(curator.id, [a.id], b.id, user);
    // Their unpublished set, followed by someone: holding that follow stops
    // the deletion after it has locked the user row, before it deletes the
    // user's waiting suggestions
    const theirs = await makeSet({ status: 'PENDING', createdById: user.id });
    await prisma.userSet.create({ data: { userId: curator.id, setId: theirs.id } });
    const release = await holdLock((tx) => tx.$queryRaw`SELECT "userId" FROM "UserSet" WHERE "setId" = ${theirs.id} FOR UPDATE`);
    const deletion = startDeletion(user.id);
    await waitForWaiters(1);
    signInAs(user);
    const reviewing = decide(correctionId, 'ACCEPT');
    await waitForWaiters(2); // the review, on the user row, holding nothing of the suggestion
    await release();
    const [deleted, reviewed] = await Promise.all([deletion.result, reviewing]);

    expect(deleted.ok).toBe(true);
    expect(reviewed.status).toBe(401);
    expect(await prisma.setCorrection.count({ where: { id: correctionId } })).toBe(0);
    const after = await prisma.set.findUniqueOrThrow({ where: { id: set.id }, include: { pins: true } });
    expect(after.pins.map((l) => l.pinId)).toEqual([a.id]);
    expect(await exists(user.id)).toBe(false);
  });
});

describe('deleting an account: what stays and what goes', () => {
  it('keeps approved pins (reassigned), removes the rest, and returns the files', async () => {
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { profileImage: 'https://example.test/me.jpg' } });
    const approved = await makePin(user.id, 'APPROVED');
    const pending = await makePin(user.id, 'PENDING');
    const shared = await makePin(user.id, 'PENDING');
    await give(curator.id, shared.id); // someone else has it: kept
    await prisma.photo.create({ data: { pinId: pending.id, url: 'https://example.test/pending.jpg' } });
    await prisma.collectionItem.create({ data: { userId: user.id, pinId: approved.id, kind: 'OWNED', photoUrl: 'https://example.test/copy.jpg' } });

    const files = await deleteUserAccount(user.id, admin.id);
    expect(files.sort()).toEqual(['https://example.test/copy.jpg', 'https://example.test/me.jpg', 'https://example.test/pending.jpg'].sort());
    expect(await prisma.pin.findUnique({ where: { id: pending.id } })).toBeNull();
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: approved.id } })).createdById).toBe(admin.id);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: shared.id } })).createdById).toBe(admin.id);
    expect(await exists(user.id)).toBe(false);
  });

  it('leaves everything as it was when the deletion fails at its last step', async () => {
    const user = await makeUser();
    const approved = await makePin(user.id, 'APPROVED');
    const pending = await makePin(user.id, 'PENDING');
    await give(user.id, approved.id);

    const cleanup = await failWritesWhere('User', 'DELETE', `OLD.id = '${user.id}'`);
    try {
      expect((await settle(deleteUserAccount(user.id, admin.id))).ok).toBe(false);
    } finally {
      await cleanup();
    }
    expect(await exists(user.id)).toBe(true);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: approved.id } })).createdById).toBe(user.id);
    expect(await prisma.pin.findUnique({ where: { id: pending.id } })).not.toBeNull();
    expect((await itemsOfUser(user.id)).map((i) => i.pinId)).toEqual([approved.id]);
  });
});
