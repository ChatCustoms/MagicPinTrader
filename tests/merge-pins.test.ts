// Merging pins (src/lib/merge-pins.ts): which merges are allowed, that
// nothing is lost, that a refused or failed merge changes nothing, and what
// happens when merges, moderation and deletion arrive at the same moment.
// Every test checks the rows left in the database, not just the response.
import { randomUUID } from 'crypto';
import { describe, expect, it } from 'vitest';
import { Prisma, type PinStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { mergePins } from '@/lib/merge-pins';
import { FINGERPRINT_MODEL, toVectorLiteral } from '@/lib/fingerprint';
import { POST as mergeRoute } from '@/app/api/pins/[id]/merge/route';
import { POST as moderateBulk } from '@/app/api/pins/moderate/bulk/route';
import { DELETE as deletePin } from '@/app/api/pins/[id]/route';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';
import { ascending, failWritesWhere, lockPinRows, nowait, settle, waitForWaiters } from './helpers/locks';

const staff = await makeUser('MODERATOR');
const submitter = await makeUser();

const pinState = (id: string) =>
  prisma.pin.findUniqueOrThrow({ where: { id }, select: { status: true, duplicateOfId: true, upcSku: true, moderationNotes: true } });
const itemsOf = (pinId: string) => prisma.collectionItem.findMany({ where: { pinId }, orderBy: { id: 'asc' } });
const merge = (d: string, k: string, opts = {}) => settle(mergePins(d, k, staff.id, opts));

async function pair(dStatus: PinStatus = 'APPROVED', kStatus: PinStatus = 'APPROVED', kCreator = submitter.id) {
  return { d: await makePin(submitter.id, dStatus), k: await makePin(kCreator, kStatus) };
}

describe('which merges are allowed', () => {
  const cases: [PinStatus, PinStatus, boolean][] = [
    ['APPROVED', 'APPROVED', true],
    ['PENDING', 'APPROVED', true],
    ['REJECTED', 'APPROVED', true],
    ['PENDING_DELETION', 'APPROVED', true],
    ['APPROVED', 'PENDING', false],
    ['APPROVED', 'REJECTED', false],
    ['APPROVED', 'PENDING_DELETION', false],
    ['PENDING', 'REJECTED', false],
    ['REJECTED', 'PENDING', false],
    ['PENDING_DELETION', 'REJECTED', false],
  ];
  it.each(cases)('%s into %s: allowed = %s', async (dStatus, kStatus, allowed) => {
    const { d, k } = await pair(dStatus, kStatus);
    const owner = await makeUser();
    await give(owner.id, d.id);
    const result = await merge(d.id, k.id);
    if (allowed) {
      expect(result.ok).toBe(true);
      expect((await pinState(d.id)).duplicateOfId).toBe(k.id);
      expect((await itemsOf(k.id)).map((i) => i.userId)).toEqual([owner.id]);
    } else {
      expect(result).toMatchObject({ ok: false, status: 409 });
      expect((await pinState(d.id)).duplicateOfId).toBeNull();
      expect((await itemsOf(d.id)).map((i) => i.userId)).toEqual([owner.id]);
    }
  });

  it('merges two pending pins only from the same submitter, with nobody else involved', async () => {
    const same = await pair('PENDING', 'PENDING');
    await give(submitter.id, same.d.id);
    expect((await merge(same.d.id, same.k.id)).ok).toBe(true);
    expect((await pinState(same.d.id)).duplicateOfId).toBe(same.k.id);

    const other = await makeUser();
    const different = await pair('PENDING', 'PENDING', other.id);
    expect(await merge(different.d.id, different.k.id)).toMatchObject({ ok: false, status: 409 });

    const collected = await pair('PENDING', 'PENDING');
    await give(other.id, collected.d.id);
    expect(await merge(collected.d.id, collected.k.id)).toMatchObject({ ok: false, status: 409 });

    const offered = await pair('PENDING', 'PENDING');
    await prisma.tradeOffer.create({
      data: { fromUserId: submitter.id, toUserId: other.id, items: { create: [{ side: 'GIVE', pinId: offered.d.id }] } },
    });
    expect(await merge(offered.d.id, offered.k.id)).toMatchObject({ ok: false, status: 409 });

    for (const p of [different, collected, offered]) expect((await pinState(p.d.id)).duplicateOfId).toBeNull();
  });

  it('refuses merged pins, missing pins and a pin merged into itself', async () => {
    const { d, k } = await pair();
    const elsewhere = await makePin(submitter.id);
    await prisma.pin.update({ where: { id: elsewhere.id }, data: { duplicateOfId: k.id } });
    expect(await merge(elsewhere.id, d.id)).toMatchObject({ ok: false, status: 409 });
    expect(await merge(d.id, elsewhere.id)).toMatchObject({ ok: false, status: 409 });
    expect(await merge(d.id, d.id)).toMatchObject({ ok: false, status: 400 });
    expect(await merge('no-such-pin', k.id)).toMatchObject({ ok: false, status: 404 });
    expect(await merge(d.id, 'no-such-pin')).toMatchObject({ ok: false, status: 404 });
    expect((await pinState(d.id)).duplicateOfId).toBeNull();
  });

  it('asks before a pin that is not approved shows its photos publicly', async () => {
    const { d, k } = await pair('PENDING', 'APPROVED');
    await prisma.photo.create({ data: { pinId: d.id, url: 'https://example.test/pending.jpg' } });

    await expect(mergePins(d.id, k.id, staff.id)).rejects.toMatchObject({ status: 409, code: 'CONFIRM_PHOTOS' });
    expect((await pinState(d.id)).duplicateOfId).toBeNull();
    expect(await prisma.photo.count({ where: { pinId: d.id } })).toBe(1);

    signInAs(staff);
    const asked = await mergeRoute(request(`/api/pins/${d.id}/merge`, { method: 'POST', body: { intoPinId: k.id } }), params(d.id));
    expect(asked.status).toBe(409);
    expect(await asked.json()).toMatchObject({ code: 'CONFIRM_PHOTOS' });

    const confirmed = await mergeRoute(
      request(`/api/pins/${d.id}/merge`, { method: 'POST', body: { intoPinId: k.id, confirmPhotosPublic: true } }),
      params(d.id)
    );
    expect(confirmed.status).toBe(200);
    expect((await pinState(d.id)).duplicateOfId).toBe(k.id);
    expect(await prisma.photo.count({ where: { pinId: k.id } })).toBe(1);
  });
});

describe('nothing is lost', () => {
  it('keeps the duplicate copy\'s differing details in the notes when combining', async () => {
    const { d, k } = await pair();
    const user = await makeUser();
    await prisma.collectionItem.create({
      data: {
        userId: user.id, pinId: d.id, kind: 'OWNED', quantity: 2, notes: 'd note', condition: 'GOOD', source: 'Trade',
        location: 'Magic Kingdom', acquiredAt: new Date('2024-05-01T00:00:00Z'), pricePaid: 12.5, photoUrl: 'https://example.test/d.jpg',
      },
    });
    await prisma.collectionItem.create({
      data: { userId: user.id, pinId: k.id, kind: 'OWNED', quantity: 3, notes: 'k note', condition: 'EXCELLENT', source: 'Store', pricePaid: 10 },
    });

    expect((await merge(d.id, k.id)).ok).toBe(true);
    const items = await itemsOf(k.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      quantity: 5,
      condition: 'EXCELLENT',
      source: 'Store',
      pricePaid: 10,
      location: 'Magic Kingdom', // empty on the kept copy: filled in
      photoUrl: 'https://example.test/d.jpg', // empty on the kept copy: filled in
      notes: `k note\n\nd note\n\nFrom merged pin “${d.title}”: condition good; source Trade; paid 12.5`,
    });
    expect(items[0].acquiredAt?.toISOString()).toBe('2024-05-01T00:00:00.000Z');
    expect(await itemsOf(d.id)).toHaveLength(0);
  });

  it('refuses a merge that would give anyone more than 999 copies, changing nothing', async () => {
    const { d, k } = await pair();
    const big = await makeUser();
    const small = await makeUser();
    await prisma.collectionItem.create({ data: { userId: big.id, pinId: d.id, kind: 'OWNED', quantity: 10 } });
    await prisma.collectionItem.create({ data: { userId: big.id, pinId: k.id, kind: 'OWNED', quantity: 990 } });
    await give(small.id, d.id);
    await prisma.photo.create({ data: { pinId: d.id, url: 'https://example.test/kept-on-d.jpg' } });
    const before = { d: await itemsOf(d.id), k: await itemsOf(k.id) };

    const result = await merge(d.id, k.id);
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(result.ok === false && result.message).toMatch(/more than 999/);
    expect(await itemsOf(d.id)).toEqual(before.d);
    expect(await itemsOf(k.id)).toEqual(before.k);
    expect(await prisma.photo.count({ where: { pinId: d.id } })).toBe(1);
    expect((await pinState(d.id)).duplicateOfId).toBeNull();
  });

  it('allows exactly 999', async () => {
    const { d, k } = await pair();
    const user = await makeUser();
    await prisma.collectionItem.create({ data: { userId: user.id, pinId: d.id, kind: 'OWNED', quantity: 10 } });
    await prisma.collectionItem.create({ data: { userId: user.id, pinId: k.id, kind: 'OWNED', quantity: 989 } });
    expect((await merge(d.id, k.id)).ok).toBe(true);
    expect((await itemsOf(k.id)).map((i) => i.quantity)).toEqual([999]);
  });

  it('keeps a dropped wishlist entry\'s notes on the copy that remains', async () => {
    // Wished for the duplicate, owns the kept pin
    const one = await pair();
    const a = await makeUser();
    await prisma.collectionItem.create({ data: { userId: a.id, pinId: one.d.id, kind: 'WISHLIST', notes: 'want mint' } });
    await prisma.collectionItem.create({ data: { userId: a.id, pinId: one.k.id, kind: 'OWNED', notes: 'mine' } });
    expect((await merge(one.d.id, one.k.id)).ok).toBe(true);
    const aItems = await itemsOf(one.k.id);
    expect(aItems.map((i) => i.kind)).toEqual(['OWNED']);
    expect(aItems[0].notes).toBe(`mine\n\nFrom your wishlist entry (removed when “${one.d.title}” was merged): want mint`);

    // Owns the duplicate, wished for the kept pin
    const two = await pair();
    const b = await makeUser();
    await prisma.collectionItem.create({ data: { userId: b.id, pinId: two.d.id, kind: 'OWNED' } });
    await prisma.collectionItem.create({ data: { userId: b.id, pinId: two.k.id, kind: 'WISHLIST', notes: 'need it', source: 'Fair' } });
    expect((await merge(two.d.id, two.k.id)).ok).toBe(true);
    const bItems = await itemsOf(two.k.id);
    expect(bItems.map((i) => i.kind)).toEqual(['OWNED']);
    expect(bItems[0].notes).toBe(`From your wishlist entry (removed when “${two.d.title}” was merged): need it; source Fair`);
  });

  it('moves set covers and links, photos, fingerprints, reports, notes, listings and earlier merges', async () => {
    const { d, k } = await pair();
    const user = await makeUser();
    const set = await makeSet({ pinIds: [d.id] });
    await prisma.set.update({ where: { id: set.id }, data: { coverPinId: d.id } });
    await prisma.photo.create({ data: { pinId: d.id, url: 'https://example.test/p.jpg' } });
    await prisma.$executeRaw`
      INSERT INTO "PinFingerprint" ("id", "pinId", "model", "embedding")
      VALUES (${randomUUID()}, ${d.id}, ${FINGERPRINT_MODEL}, ${toVectorLiteral(Array(512).fill(0.01))}::vector)`;
    const report = await prisma.report.create({ data: { pinId: d.id, reporterId: user.id, reason: 'DUPLICATE' } });
    await prisma.pin.update({ where: { id: d.id }, data: { moderationNotes: 'dup note' } });
    const earlier = await makePin(submitter.id);
    await prisma.pin.update({ where: { id: earlier.id }, data: { duplicateOfId: d.id } });
    const dItem = await give(user.id, d.id);
    const kItem = await give(user.id, k.id);
    const listing = await prisma.tradeListing.create({ data: { collectionItemId: dItem.id } });

    expect((await merge(d.id, k.id)).ok).toBe(true);
    expect(await prisma.set.findUniqueOrThrow({ where: { id: set.id } })).toMatchObject({ coverPinId: k.id });
    expect(await prisma.pinOnSet.count({ where: { setId: set.id, pinId: k.id } })).toBe(1);
    expect(await prisma.photo.count({ where: { pinId: k.id } })).toBe(1);
    expect(await prisma.pinFingerprint.count({ where: { pinId: k.id } })).toBe(1);
    expect(await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).toMatchObject({ status: 'RESOLVED', resolvedById: staff.id });
    expect((await pinState(k.id)).moderationNotes).toBe(`From merged pin “${d.title}”: dup note`);
    expect((await pinState(earlier.id)).duplicateOfId).toBe(k.id);
    expect(await prisma.tradeListing.findUniqueOrThrow({ where: { id: listing.id } })).toMatchObject({ collectionItemId: kItem.id });
  });

  it('moves a UPC/SKU the kept pin lacks, and notes one it can\'t take', async () => {
    const t = randomUUID().slice(0, 8);
    const moves = await pair();
    await prisma.pin.update({ where: { id: moves.d.id }, data: { upcSku: `UPC-A-${t}` } });
    expect((await merge(moves.d.id, moves.k.id)).ok).toBe(true);
    expect((await pinState(moves.k.id)).upcSku).toBe(`UPC-A-${t}`);
    expect((await pinState(moves.d.id)).upcSku).toBeNull();

    const both = await pair();
    await prisma.pin.update({ where: { id: both.d.id }, data: { upcSku: `UPC-B-${t}` } });
    await prisma.pin.update({ where: { id: both.k.id }, data: { upcSku: `UPC-C-${t}` } });
    expect((await merge(both.d.id, both.k.id)).ok).toBe(true);
    expect(await pinState(both.k.id)).toMatchObject({ upcSku: `UPC-C-${t}`, moderationNotes: `UPC/SKU of merged pin “${both.d.title}”: UPC-B-${t}` });
    expect((await pinState(both.d.id)).upcSku).toBe(`UPC-B-${t}`);
  });

  it('refuses while an open offer has both pins on one side; a finished one loses the copy, noted', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const offerWith = (status: 'PENDING' | 'COMPLETED', d: string, k: string) =>
      prisma.tradeOffer.create({
        data: { fromUserId: a.id, toUserId: b.id, status, items: { create: [{ side: 'GIVE', pinId: d }, { side: 'GIVE', pinId: k }] } },
      });

    const open = await pair();
    const openOffer = await offerWith('PENDING', open.d.id, open.k.id);
    expect(await merge(open.d.id, open.k.id)).toMatchObject({ ok: false, status: 409 });
    expect(await prisma.tradeOfferItem.count({ where: { offerId: openOffer.id } })).toBe(2);
    expect((await pinState(open.d.id)).duplicateOfId).toBeNull();

    const done = await pair();
    const doneOffer = await offerWith('COMPLETED', done.d.id, done.k.id);
    const other = await prisma.tradeOffer.create({
      data: { fromUserId: a.id, toUserId: b.id, items: { create: [{ side: 'GET', pinId: done.d.id }] } },
    });
    expect((await merge(done.d.id, done.k.id)).ok).toBe(true);
    expect((await prisma.tradeOfferItem.findMany({ where: { offerId: doneOffer.id } })).map((i) => i.pinId)).toEqual([done.k.id]);
    expect((await prisma.tradeOfferItem.findMany({ where: { offerId: other.id } })).map((i) => i.pinId)).toEqual([done.k.id]);
    expect((await pinState(done.k.id)).moderationNotes).toContain(doneOffer.id);
  });

  it('leaves everything as it was when the merge fails at its last step', async () => {
    const { d, k } = await pair();
    const user = await makeUser();
    const t = randomUUID().slice(0, 8);
    await prisma.pin.update({ where: { id: d.id }, data: { upcSku: `UPC-R-${t}`, moderationNotes: 'dup note' } });
    const set = await makeSet({ pinIds: [d.id] });
    await prisma.set.update({ where: { id: set.id }, data: { coverPinId: d.id } });
    await prisma.photo.create({ data: { pinId: d.id, url: 'https://example.test/r.jpg' } });
    await prisma.report.create({ data: { pinId: d.id, reporterId: user.id, reason: 'DUPLICATE' } });
    await give(user.id, d.id);
    await give(user.id, k.id);

    const cleanup = await failWritesWhere('Pin', 'UPDATE', `OLD.id = '${d.id}' AND NEW."duplicateOfId" IS NOT NULL`);
    try {
      expect((await merge(d.id, k.id)).ok).toBe(false);
    } finally {
      await cleanup();
    }
    expect(await pinState(d.id)).toMatchObject({ duplicateOfId: null, upcSku: `UPC-R-${t}` });
    expect(await pinState(k.id)).toMatchObject({ upcSku: null, moderationNotes: null });
    expect((await itemsOf(d.id)).map((i) => i.quantity)).toEqual([1]);
    expect((await itemsOf(k.id)).map((i) => i.quantity)).toEqual([1]);
    expect(await prisma.photo.count({ where: { pinId: d.id } })).toBe(1);
    expect(await prisma.set.findUniqueOrThrow({ where: { id: set.id } })).toMatchObject({ coverPinId: d.id });
    expect(await prisma.report.count({ where: { pinId: d.id, status: 'OPEN' } })).toBe(1);
  });
});

describe('at the same moment', () => {
  // Both operations read, then queue on the held pin rows; releasing lets
  // them run one after the other. Which goes first is up to Postgres, so the
  // checks hold either way.
  it('two merges of the same pair in opposite directions: one wins, nothing breaks', async () => {
    const { d, k } = await pair();
    const user = await makeUser();
    await give(user.id, d.id);
    const release = await lockPinRows([d.id, k.id]);
    const first = merge(d.id, k.id);
    const second = merge(k.id, d.id);
    await waitForWaiters(2);
    await release();
    const results = await Promise.all([first, second]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ status: 409 });
    const [ds, ks] = [await pinState(d.id), await pinState(k.id)];
    const survivor = ds.duplicateOfId ? k.id : d.id;
    expect([ds.duplicateOfId, ks.duplicateOfId].filter(Boolean)).toEqual([survivor]);
    expect((await prisma.collectionItem.findMany({ where: { userId: user.id } })).map((i) => i.pinId)).toEqual([survivor]);
  });

  it('one pin merged into two different pins at once: only one merge happens', async () => {
    const d = await makePin(submitter.id);
    const [k1, k2] = [await makePin(submitter.id), await makePin(submitter.id)];
    const release = await lockPinRows([d.id]);
    const results = [merge(d.id, k1.id), merge(d.id, k2.id)];
    await waitForWaiters(2);
    await release();
    const settled = await Promise.all(results);
    expect(settled.filter((r) => r.ok)).toHaveLength(1);
    expect(settled.find((r) => !r.ok)).toMatchObject({ status: 409 });
    expect([k1.id, k2.id]).toContain((await pinState(d.id)).duplicateOfId);
  });

  it('a merge into the duplicate while it is being merged never leaves a chain', async () => {
    const d = await makePin(submitter.id);
    const [k, x] = [await makePin(submitter.id), await makePin(submitter.id)];
    const release = await lockPinRows([d.id]);
    const results = [merge(d.id, k.id), merge(x.id, d.id)];
    await waitForWaiters(2);
    await release();
    const [dk, xd] = await Promise.all(results);

    expect(dk.ok).toBe(true);
    expect((await pinState(d.id)).duplicateOfId).toBe(k.id);
    // Either x was merged first and now points at k, or its merge was refused
    if (xd.ok) expect((await pinState(x.id)).duplicateOfId).toBe(k.id);
    else expect(xd).toMatchObject({ status: 409 });
    const chains = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Pin" a JOIN "Pin" b ON a."duplicateOfId" = b.id
      WHERE b."duplicateOfId" IS NOT NULL AND a.id = ANY(${[d.id, k.id, x.id]}::text[])`;
    expect(chains[0].n).toBe(0);
  });

  it('a merge and bulk moderation of the same pins never deadlock', async () => {
    const [p1, p2] = [await makePin(submitter.id, 'PENDING'), await makePin(submitter.id, 'PENDING')];
    signInAs(staff);
    const release = await lockPinRows([p1.id, p2.id]);
    const merging = merge(p2.id, p1.id);
    const moderating = moderateBulk(
      request('/api/pins/moderate/bulk', { method: 'POST', body: { action: 'APPROVE', pins: [{ pinId: p1.id }, { pinId: p2.id }] } })
    );
    await waitForWaiters(2);
    await release();
    const [merged, moderated] = await Promise.all([merging, moderating]);

    expect(merged.ok).toBe(true); // allowed whichever runs first
    expect(moderated.status).toBe(200);
    expect(await pinState(p1.id)).toMatchObject({ status: 'APPROVED', duplicateOfId: null });
    expect((await pinState(p2.id)).duplicateOfId).toBe(p1.id);
  });

  it('a merge and deleting the duplicate: exactly one happens', async () => {
    const d = await makePin(submitter.id, 'PENDING');
    const k = await makePin(submitter.id);
    signInAs(submitter);
    const release = await lockPinRows([d.id]);
    const merging = merge(d.id, k.id);
    const deleting = deletePin(request(`/api/pins/${d.id}`, { method: 'DELETE' }), params(d.id));
    await waitForWaiters(2);
    await release();
    const [merged, deleted] = await Promise.all([merging, deleting]);

    const left = await prisma.pin.findUnique({ where: { id: d.id } });
    if (merged.ok) {
      expect(deleted.status).toBe(404); // a merged pin is hidden from its submitter
      expect(left?.duplicateOfId).toBe(k.id);
    } else {
      expect(merged).toMatchObject({ status: 404 });
      expect(deleted.status).toBe(200);
      expect(left).toBeNull();
    }
  });
});

describe('bulk moderation lock order', () => {
  it('locks the requested pins in ascending order before changing any', async () => {
    const made = [await makePin(submitter.id, 'PENDING'), await makePin(submitter.id, 'PENDING')];
    const [low, high] = await ascending('Pin', made.map((p) => p.id));
    signInAs(staff);
    const release = await lockPinRows([low]);
    // Listed high first, both with notes (one update each): the order asked
    // for must not decide the order locked in
    const moderating = moderateBulk(
      request('/api/pins/moderate/bulk', {
        method: 'POST',
        body: { action: 'REJECT', pins: [{ pinId: high, notes: 'blurry' }, { pinId: low, notes: 'blurry' }] },
      })
    );
    await waitForWaiters(1);
    expect(await nowait(Prisma.sql`SELECT id FROM "Pin" WHERE id = ${high} FOR UPDATE NOWAIT`)).toBe('free'); // not locked before the lower one
    await release();

    const res = await moderating;
    expect(res.status).toBe(200);
    expect((await res.json()).done.sort()).toEqual([low, high].sort());
    expect((await pinState(low)).status).toBe('REJECTED');
    expect((await pinState(high)).status).toBe('REJECTED');
  });
});
