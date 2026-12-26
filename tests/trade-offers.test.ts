// Trade offers: the normal life of an offer, and what happens when two
// actions on the same offer (or the same copy of a pin) arrive at once.
//
// The race tests are deterministic: a separate transaction holds a row lock
// (SELECT ... FOR UPDATE) while the two actions start, so both read the
// same starting state and then queue on the lock; releasing it lets them
// run one after the other on stale reads, which is the dangerous case.
import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { actOnOffer, addMessage, createOffer, createOfferSchema, getOffer, type OfferAction } from '@/lib/trade-offers';
import { makePin, makeUser, params, request, signInAs } from './helpers';

// The routes send emails after responding; not wanted in tests
vi.mock('@/lib/trade-alerts', () => ({ alertNewOffer: vi.fn(), alertOfferAccepted: vi.fn(), alertNewMessage: vi.fn() }));
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: vi.fn() }));

const { PATCH: patchOffer, GET: getOfferRoute } = await import('@/app/api/offers/[id]/route');

// ---------- setup helpers ----------

async function own(userId: string, pinId: string, quantity = 1, photoUrl: string | null = null) {
  return prisma.collectionItem.create({ data: { userId, pinId, kind: 'OWNED', quantity, photoUrl } });
}

async function list(userId: string, pinId: string, quantity = 1) {
  const item = await own(userId, pinId, quantity);
  const listing = await prisma.tradeListing.create({ data: { collectionItemId: item.id } });
  return { item, listing };
}

async function offer(from: string, to: string, getPinIds: string[], givePinIds: string[], extra: { message?: string; counterOfId?: string } = {}) {
  return createOffer(from, createOfferSchema.parse({ toUserId: to, getPinIds, givePinIds, ...extra }));
}

async function owned(userId: string, pinId: string) {
  const item = await prisma.collectionItem.findUnique({
    where: { userId_pinId_kind: { userId, pinId, kind: 'OWNED' } },
    select: { quantity: true },
  });
  return item?.quantity ?? 0;
}

const statusOf = async (id: string) => (await prisma.tradeOffer.findUniqueOrThrow({ where: { id } })).status;

// Two traders: B lists pin `theirs`; A owns pin `mine` to give
async function trade(opts: { theirsQty?: number; mineQty?: number } = {}) {
  const [a, b] = [await makeUser(), await makeUser()];
  const theirs = await makePin(b.id);
  const mine = await makePin(a.id);
  const listed = await list(b.id, theirs.id, opts.theirsQty ?? 1);
  await own(a.id, mine.id, opts.mineQty ?? 1);
  return { a, b, theirs, mine, listed };
}

// An accepted offer: A gives `mine`, gets `theirs`
async function accepted(opts: { theirsQty?: number; mineQty?: number } = {}) {
  const t = await trade(opts);
  const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
  await actOnOffer(t.b.id, o.id, 'ACCEPT');
  return { ...t, offerId: o.id };
}

// Two accepted offers (from A and from C) for B's listed pin
async function promisedTwice(theirsQty: number) {
  const t = await trade({ theirsQty });
  const c = await makeUser();
  const cPin = await makePin(c.id);
  await own(c.id, cPin.id);
  const first = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
  const second = await offer(c.id, t.b.id, [t.theirs.id], [cPin.id]);
  await actOnOffer(t.b.id, first.id, 'ACCEPT');
  await actOnOffer(t.b.id, second.id, 'ACCEPT');
  return { ...t, c, cPin, offerId: first.id, second };
}

// ---------- race helpers ----------

// Holds a row lock in its own transaction until release() is called
async function holdLock(lock: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let release!: () => void;
  let ready!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const isReady = new Promise<void>((r) => (ready = r));
  const done = prisma.$transaction(
    async (tx) => {
      await lock(tx);
      ready();
      await released;
    },
    { timeout: 15_000 }
  );
  await isReady;
  return async () => {
    release();
    await done;
  };
}

const lockOffer = (id: string) => holdLock((tx) => tx.$queryRaw`SELECT id FROM "TradeOffer" WHERE id = ${id} FOR UPDATE`);
const lockItem = (userId: string, pinId: string) =>
  holdLock((tx) => tx.$queryRaw`SELECT id FROM "CollectionItem" WHERE "userId" = ${userId} AND "pinId" = ${pinId} AND kind = 'OWNED' FOR UPDATE`);

// Waits until `n` database sessions are queued on a lock
async function waitForWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Expected ${n} sessions waiting on a lock`);
}

// Starts an action and records how it ended (never rejects)
function start(userId: string, offerId: string, action: OfferAction) {
  return actOnOffer(userId, offerId, action).then(
    () => ({ ok: true as const, status: 200 }),
    (e: { status?: number; message?: string }) => ({ ok: false as const, status: e.status ?? 500, message: e.message })
  );
}

// ---------- the normal life of an offer ----------

describe('making an offer', () => {
  it('asks only for pins the other trader has listed', async () => {
    const t = await trade();
    const unlisted = await makePin(t.b.id);
    await own(t.b.id, unlisted.id);
    await expect(offer(t.a.id, t.b.id, [unlisted.id], [t.mine.id])).rejects.toMatchObject({ status: 400 });
    await expect(offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id])).resolves.toHaveProperty('id');
  });

  it('offers only pins the sender owns, never to themselves', async () => {
    const t = await trade();
    const notMine = await makePin(t.b.id);
    await expect(offer(t.a.id, t.b.id, [t.theirs.id], [notMine.id])).rejects.toMatchObject({ status: 400 });
    await expect(offer(t.b.id, t.b.id, [t.theirs.id], [], { message: 'hi' })).rejects.toMatchObject({ status: 400 });
  });

  it('allows at most 3 waiting offers to one trader', async () => {
    const t = await trade();
    for (let i = 0; i < 3; i++) await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    await expect(offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id])).rejects.toMatchObject({ status: 400 });
  });

  it('a counter-offer marks the original countered and may ask for the pins offered', async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    // B asks for A's offered pin (not listed by A) and gives the listed one
    const c = await offer(t.b.id, t.a.id, [t.mine.id], [t.theirs.id], { counterOfId: o.id });
    expect(await statusOf(o.id)).toBe('COUNTERED');
    expect(await statusOf(c.id)).toBe('PENDING');
    // The original can't be countered or accepted again
    await expect(offer(t.b.id, t.a.id, [t.mine.id], [], { counterOfId: o.id, message: 'again' })).rejects.toMatchObject({ status: 400 });
    await expect(actOnOffer(t.b.id, o.id, 'ACCEPT')).rejects.toMatchObject({ status: 400 });
  });
});

describe('who may see and act on an offer', () => {
  it('is only the two traders', async () => {
    const t = await trade();
    const stranger = await makeUser();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id], { message: 'hello' });
    await expect(getOffer(stranger.id, o.id)).rejects.toMatchObject({ status: 404 });
    await expect(actOnOffer(stranger.id, o.id, 'ACCEPT')).rejects.toMatchObject({ status: 404 });
    await expect(actOnOffer(stranger.id, o.id, 'CANCEL')).rejects.toMatchObject({ status: 404 });
    await expect(addMessage(stranger.id, o.id, 'hi')).rejects.toMatchObject({ status: 404 });
    expect((await getOffer(t.b.id, o.id)).messages).toHaveLength(1);
  });

  it('the routes answer 401 signed out and 404 to anyone else', async () => {
    const t = await trade();
    const stranger = await makeUser();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    signInAs(null);
    expect((await getOfferRoute(request(`/api/offers/${o.id}`), params(o.id))).status).toBe(401);
    signInAs(stranger);
    expect((await getOfferRoute(request(`/api/offers/${o.id}`), params(o.id))).status).toBe(404);
    const res = await patchOffer(request(`/api/offers/${o.id}`, { method: 'PATCH', body: { action: 'ACCEPT' } }), params(o.id));
    expect(res.status).toBe(404);
    expect(await statusOf(o.id)).toBe('PENDING');
    signInAs(t.b);
    const ok = await patchOffer(request(`/api/offers/${o.id}`, { method: 'PATCH', body: { action: 'ACCEPT' } }), params(o.id));
    expect(ok.status).toBe(200);
    expect(await statusOf(o.id)).toBe('ACCEPTED');
  });
});

describe('answering an offer', () => {
  it('only the recipient accepts or declines; the listing shows pending while accepted', async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    await expect(actOnOffer(t.a.id, o.id, 'ACCEPT')).rejects.toMatchObject({ status: 400 });
    await expect(actOnOffer(t.a.id, o.id, 'DECLINE')).rejects.toMatchObject({ status: 400 });
    await actOnOffer(t.b.id, o.id, 'ACCEPT');
    expect(await statusOf(o.id)).toBe('ACCEPTED');
    expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: t.listed.listing.id } })).status).toBe('PENDING');
    // Cancelling puts the listing back
    await actOnOffer(t.a.id, o.id, 'CANCEL');
    expect(await statusOf(o.id)).toBe('CANCELLED');
    expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: t.listed.listing.id } })).status).toBe('LISTED');
  });

  it('declined offers are closed to actions and messages', async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    await actOnOffer(t.b.id, o.id, 'DECLINE');
    expect(await statusOf(o.id)).toBe('DECLINED');
    await expect(actOnOffer(t.b.id, o.id, 'ACCEPT')).rejects.toMatchObject({ status: 400 });
    await expect(actOnOffer(t.a.id, o.id, 'CANCEL')).rejects.toMatchObject({ status: 400 });
    await expect(addMessage(t.a.id, o.id, 'please?')).rejects.toMatchObject({ status: 400 });
  });

  it('only the sender cancels a waiting offer', async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    await expect(actOnOffer(t.b.id, o.id, 'CANCEL')).rejects.toMatchObject({ status: 400 });
    await actOnOffer(t.a.id, o.id, 'CANCEL');
    expect(await statusOf(o.id)).toBe('CANCELLED');
  });

  it("can't be accepted once a pin has left the giver's collection", async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    await prisma.collectionItem.deleteMany({ where: { userId: t.a.id, pinId: t.mine.id } });
    await expect(actOnOffer(t.b.id, o.id, 'ACCEPT')).rejects.toMatchObject({ status: 409 });
    expect(await statusOf(o.id)).toBe('PENDING');
  });
});

describe('completing a trade', () => {
  it('needs both confirmations, then moves the pins once', async () => {
    const t = await accepted();
    await prisma.collectionItem.create({ data: { userId: t.a.id, pinId: t.theirs.id, kind: 'WISHLIST' } });
    await prisma.collectionItem.update({
      where: { userId_pinId_kind: { userId: t.a.id, pinId: t.mine.id, kind: 'OWNED' } },
      data: { photoUrl: 'https://example.test/a.jpg' },
    });

    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    expect(await statusOf(t.offerId)).toBe('ACCEPTED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(0);
    // Confirming again changes nothing
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    expect(await statusOf(t.offerId)).toBe('ACCEPTED');

    const { removedPhotos } = await actOnOffer(t.b.id, t.offerId, 'CONFIRM');
    expect(await statusOf(t.offerId)).toBe('COMPLETED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(1);
    expect(await owned(t.a.id, t.mine.id)).toBe(0);
    expect(await owned(t.b.id, t.mine.id)).toBe(1);
    expect(await owned(t.b.id, t.theirs.id)).toBe(0);
    expect(removedPhotos).toContain('https://example.test/a.jpg');
    // The wish is fulfilled; the traded copy is recorded as from a trade
    expect(await prisma.collectionItem.count({ where: { userId: t.a.id, pinId: t.theirs.id, kind: 'WISHLIST' } })).toBe(0);
    const got = await prisma.collectionItem.findUniqueOrThrow({ where: { userId_pinId_kind: { userId: t.a.id, pinId: t.theirs.id, kind: 'OWNED' } } });
    expect(got.source).toBe('Trade');
    // B had one copy: the item and its listing are gone
    expect(await prisma.tradeListing.count({ where: { id: t.listed.listing.id } })).toBe(0);
    // A completed trade can't be cancelled or confirmed again
    await expect(actOnOffer(t.a.id, t.offerId, 'CANCEL')).rejects.toMatchObject({ status: 400 });
    await expect(actOnOffer(t.b.id, t.offerId, 'CONFIRM')).rejects.toMatchObject({ status: 400 });
  });

  it('takes one copy from a duplicate and marks its listing traded', async () => {
    const t = await accepted({ theirsQty: 3 });
    await own(t.a.id, t.theirs.id, 2); // A already has two
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await actOnOffer(t.b.id, t.offerId, 'CONFIRM');
    expect(await owned(t.b.id, t.theirs.id)).toBe(2);
    expect(await owned(t.a.id, t.theirs.id)).toBe(3);
    expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: t.listed.listing.id } })).status).toBe('TRADED');
  });

  it("fails and changes nothing when a giver no longer has the pin", async () => {
    const t = await accepted();
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await prisma.collectionItem.deleteMany({ where: { userId: t.b.id, pinId: t.theirs.id } });
    await expect(actOnOffer(t.b.id, t.offerId, 'CONFIRM')).rejects.toMatchObject({ status: 409 });
    expect(await statusOf(t.offerId)).toBe('ACCEPTED');
    expect(await owned(t.a.id, t.mine.id)).toBe(1);
    expect(await owned(t.b.id, t.mine.id)).toBe(0);
    const o = await prisma.tradeOffer.findUniqueOrThrow({ where: { id: t.offerId } });
    expect(o.toConfirmedAt).toBeNull();
  });

  it('one copy promised in two accepted offers goes to the first to complete', async () => {
    const { c, cPin, second, ...t } = await promisedTwice(1);

    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await actOnOffer(t.b.id, t.offerId, 'CONFIRM');
    await actOnOffer(c.id, second.id, 'CONFIRM');
    await expect(actOnOffer(t.b.id, second.id, 'CONFIRM')).rejects.toMatchObject({ status: 409 });
    expect(await owned(t.a.id, t.theirs.id)).toBe(1);
    expect(await owned(c.id, t.theirs.id)).toBe(0);
    expect(await owned(c.id, cPin.id)).toBe(1);
  });
});

// ---------- two actions at once ----------

describe('two actions at the same moment', () => {
  it('cancel arriving just after the final confirmation is refused; the trade stands', async () => {
    const t = await accepted();
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    const release = await lockOffer(t.offerId);
    const confirm = start(t.b.id, t.offerId, 'CONFIRM');
    await waitForWaiters(1);
    const cancel = start(t.a.id, t.offerId, 'CANCEL');
    await waitForWaiters(2);
    await release();
    const [c1, c2] = await Promise.all([confirm, cancel]);

    expect(c1.ok).toBe(true);
    expect(c2).toMatchObject({ ok: false, status: 409 });
    expect(await statusOf(t.offerId)).toBe('COMPLETED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(1);
    expect(await owned(t.b.id, t.mine.id)).toBe(1);
  });

  it('confirmation arriving just after a cancel is refused; nothing moves', async () => {
    const t = await accepted();
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    const release = await lockOffer(t.offerId);
    const cancel = start(t.a.id, t.offerId, 'CANCEL');
    await waitForWaiters(1);
    const confirm = start(t.b.id, t.offerId, 'CONFIRM');
    await waitForWaiters(2);
    await release();
    const [c1, c2] = await Promise.all([cancel, confirm]);

    expect(c1.ok).toBe(true);
    expect(c2).toMatchObject({ ok: false, status: 409 });
    expect(await statusOf(t.offerId)).toBe('CANCELLED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(0);
    expect(await owned(t.a.id, t.mine.id)).toBe(1);
    expect(await owned(t.b.id, t.theirs.id)).toBe(1);
    expect(await owned(t.b.id, t.mine.id)).toBe(0);
  });

  it('both traders confirming at once completes the trade exactly once', async () => {
    const t = await accepted();
    const release = await lockOffer(t.offerId);
    const one = start(t.a.id, t.offerId, 'CONFIRM');
    const two = start(t.b.id, t.offerId, 'CONFIRM');
    await waitForWaiters(2);
    await release();
    const results = await Promise.all([one, two]);

    expect(results.every((r) => r.ok)).toBe(true);
    const o = await prisma.tradeOffer.findUniqueOrThrow({ where: { id: t.offerId } });
    expect(o.fromConfirmedAt).not.toBeNull();
    expect(o.toConfirmedAt).not.toBeNull();
    expect(o.status).toBe('COMPLETED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(1);
    expect(await owned(t.b.id, t.mine.id)).toBe(1);
  });

  it('the same confirmation sent twice moves the pins once', async () => {
    const t = await accepted({ theirsQty: 3, mineQty: 3 });
    await own(t.a.id, t.theirs.id, 1);
    await own(t.b.id, t.mine.id, 1);
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    const release = await lockOffer(t.offerId);
    const one = start(t.b.id, t.offerId, 'CONFIRM');
    const two = start(t.b.id, t.offerId, 'CONFIRM');
    await waitForWaiters(2);
    await release();
    const results = await Promise.all([one, two]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(await statusOf(t.offerId)).toBe('COMPLETED');
    expect(await owned(t.b.id, t.theirs.id)).toBe(2);
    expect(await owned(t.a.id, t.theirs.id)).toBe(2);
    expect(await owned(t.a.id, t.mine.id)).toBe(2);
    expect(await owned(t.b.id, t.mine.id)).toBe(2);
  });

  it('accept and decline at once: one wins, the other is refused', async () => {
    const t = await trade();
    const o = await offer(t.a.id, t.b.id, [t.theirs.id], [t.mine.id]);
    const release = await lockOffer(o.id);
    const accept = start(t.b.id, o.id, 'ACCEPT');
    await waitForWaiters(1);
    const decline = start(t.b.id, o.id, 'DECLINE');
    await waitForWaiters(2);
    await release();
    const [r1, r2] = await Promise.all([accept, decline]);

    expect(r1.ok).toBe(true);
    expect(r2).toMatchObject({ ok: false, status: 409 });
    expect(await statusOf(o.id)).toBe('ACCEPTED');
    expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: t.listed.listing.id } })).status).toBe('PENDING');
  });

  it('two trades completing at once from the same copies never hand out more than exist', async () => {
    // B has 2 copies; A and C each have an accepted offer for one
    const { c, second, ...t } = await promisedTwice(2);
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await actOnOffer(c.id, second.id, 'CONFIRM');

    const release = await lockItem(t.b.id, t.theirs.id);
    const one = start(t.b.id, t.offerId, 'CONFIRM');
    const two = start(t.b.id, second.id, 'CONFIRM');
    await waitForWaiters(2);
    await release();
    const results = await Promise.all([one, two]);

    const given = (await owned(t.a.id, t.theirs.id)) + (await owned(c.id, t.theirs.id));
    const left = await owned(t.b.id, t.theirs.id);
    expect(given + left).toBe(2);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(left).toBe(0);
    expect(await statusOf(t.offerId)).toBe('COMPLETED');
    expect(await statusOf(second.id)).toBe('COMPLETED');
  });

  it('a third trade for copies already gone fails cleanly instead of going negative', async () => {
    // B has 1 copy promised in two accepted offers, both completing at once
    const { c, second, ...t } = await promisedTwice(1);
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await actOnOffer(c.id, second.id, 'CONFIRM');

    const release = await lockItem(t.b.id, t.theirs.id);
    const one = start(t.b.id, t.offerId, 'CONFIRM');
    const two = start(t.b.id, second.id, 'CONFIRM');
    await waitForWaiters(2);
    await release();
    const results = await Promise.all([one, two]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ status: 409 });
    const given = (await owned(t.a.id, t.theirs.id)) + (await owned(c.id, t.theirs.id));
    expect(given).toBe(1);
    expect(await owned(t.b.id, t.theirs.id)).toBe(0);
    // The loser's own pin stayed put
    const loserOffer = results[0].ok ? second.id : t.offerId;
    expect(await statusOf(loserOffer)).toBe('ACCEPTED');
  });
});

// ---------- pins removed from the catalog (F21) ----------

describe('a pin removed from the catalog after the offer was accepted', () => {
  it("can't be traded: confirming is refused and nothing moves", async () => {
    const t = await accepted();
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await prisma.pin.update({ where: { id: t.theirs.id }, data: { status: 'REJECTED' } }); // taken down
    await expect(actOnOffer(t.b.id, t.offerId, 'CONFIRM')).rejects.toMatchObject({ status: 409 });
    const o = await prisma.tradeOffer.findUniqueOrThrow({ where: { id: t.offerId } });
    expect(o.status).toBe('ACCEPTED');
    expect(o.toConfirmedAt).toBeNull();
    expect(await owned(t.b.id, t.theirs.id)).toBe(1);
    expect(await owned(t.a.id, t.theirs.id)).toBe(0);
    expect(await owned(t.a.id, t.mine.id)).toBe(1);
    // The traders can still cancel it
    await actOnOffer(t.b.id, t.offerId, 'CANCEL');
    expect(await statusOf(t.offerId)).toBe('CANCELLED');
  });

  it('is refused before anyone has confirmed, and for a merged-away pin', async () => {
    const t = await accepted();
    const keep = await makePin(t.a.id);
    await prisma.pin.update({ where: { id: t.mine.id }, data: { duplicateOfId: keep.id } });
    await expect(actOnOffer(t.a.id, t.offerId, 'CONFIRM')).rejects.toMatchObject({ status: 409 });
    expect((await prisma.tradeOffer.findUniqueOrThrow({ where: { id: t.offerId } })).fromConfirmedAt).toBeNull();
  });

  it('can be traded again once a moderator restores it', async () => {
    const t = await accepted();
    await prisma.pin.update({ where: { id: t.theirs.id }, data: { status: 'REJECTED' } });
    await expect(actOnOffer(t.a.id, t.offerId, 'CONFIRM')).rejects.toMatchObject({ status: 409 });
    await prisma.pin.update({ where: { id: t.theirs.id }, data: { status: 'APPROVED' } });
    await actOnOffer(t.a.id, t.offerId, 'CONFIRM');
    await actOnOffer(t.b.id, t.offerId, 'CONFIRM');
    expect(await statusOf(t.offerId)).toBe('COMPLETED');
    expect(await owned(t.a.id, t.theirs.id)).toBe(1);
  });
});
