// Attaching things to a pin while a moderator merges it (Task 0b).
//
// Every operation that adds a row pointing at a pin (a collection item, a
// photo, a report, a trade listing or offer, a set link) or changes the pin
// locks it first (src/lib/pin-lock.ts) and checks it again under the lock.
// So whatever a merge does at the same moment, nothing ends up attached to
// the merged pin: the operation is either added to the kept pin (collecting
// only), or refused.
//
// Each race freezes a merge after it has locked both pins (by holding one of
// the duplicate's collection items, which the merge locks next), starts the
// operation, waits until it is queued behind the merge, then lets the merge
// finish. No sleeps decide anything.
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { mergePins } from '@/lib/merge-pins';
import { actOnOffer, createOffer, createOfferSchema } from '@/lib/trade-offers';
import { POST as addOne } from '@/app/api/collection/route';
import { POST as addBulk } from '@/app/api/collection/bulk/route';
import { POST as addPhotos } from '@/app/api/pins/[id]/photos/route';
import { POST as reportPin } from '@/app/api/pins/[id]/report/route';
import { PATCH as editPin } from '@/app/api/pins/[id]/route';
import { POST as listForTrade } from '@/app/api/trade/route';
import { POST as addSetPins } from '@/app/api/lookup/sets/[id]/pins/route';
import { POST as submitSet } from '@/app/api/sets/route';
import { PATCH as editSet } from '@/app/api/sets/[id]/route';
import { POST as suggestFix } from '@/app/api/sets/[id]/corrections/route';
import { POST as reviewFix } from '@/app/api/corrections/[id]/review/route';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';
import { ascending, holdLock, lockPinRows, nowait, settle, waitForWaiters } from './helpers/locks';

// The photo route only takes the uploader's own Cloudinary files; these
// tests are about locking, so any URL passes here
vi.mock('@/lib/cloudinary', async (original) => ({
  ...(await original<typeof import('@/lib/cloudinary')>()),
  isOwnCloudinaryUrl: () => true,
}));

const staff = await makeUser('MODERATOR');
const submitter = await makeUser();

// Duplicate D and kept pin K (both approved), with a collector whose copy of
// D the test holds to freeze the merge
async function mergeCase() {
  const d = await makePin(submitter.id);
  const k = await makePin(submitter.id);
  const holder = await makeUser();
  const held = await give(holder.id, d.id);
  return { d, k, held };
}

// Starts merging D into K and returns once the merge holds both pins and is
// waiting for the held item. finish() lets it complete and returns its result.
async function frozenMerge(c: { d: { id: string }; k: { id: string }; held: { id: string } }) {
  const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "CollectionItem" WHERE id = ${c.held.id} FOR UPDATE`);
  const merging = settle(mergePins(c.d.id, c.k.id, staff.id));
  await waitForWaiters(1);
  return {
    // Merge first, then the operation queued behind it (waiting for 2: the
    // merge on the item and the operation on the pin)
    async finish() {
      await waitForWaiters(2);
      await release();
      return merging;
    },
  };
}

const itemsOn = (pinId: string) => prisma.collectionItem.findMany({ where: { pinId }, select: { userId: true, kind: true } });
const json = async (res: Response) => ({ status: res.status, body: await res.json() });

describe('collecting a pin while it is merged', () => {
  it('a single add lands on the kept pin and says so', async () => {
    const c = await mergeCase();
    const me = await makeUser();
    signInAs(me);
    const merge = await frozenMerge(c);
    const adding = addOne(request('/api/collection', { method: 'POST', body: { pinId: c.d.id, kind: 'OWNED' } }));
    expect((await merge.finish()).ok).toBe(true);

    const res = await json(await adding);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ pinId: c.k.id, mergedFrom: c.d.id });
    expect((await itemsOn(c.d.id)).length).toBe(0);
    expect(await itemsOn(c.k.id)).toContainEqual({ userId: me.id, kind: 'OWNED' });
  });

  it('a bulk add retries once and adds the kept pin, reporting the redirect', async () => {
    const c = await mergeCase();
    const a = await makePin(submitter.id);
    const me = await makeUser();
    signInAs(me);
    const merge = await frozenMerge(c);
    const adding = addBulk(request('/api/collection/bulk', { method: 'POST', body: { kind: 'OWNED', pinIds: [a.id, c.d.id] } }));
    expect((await merge.finish()).ok).toBe(true);

    const res = await json(await adding);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: 2, already: 0, owned: 0, unavailable: 0, merged: 1, redirects: [{ from: c.d.id, to: c.k.id }] });
    expect((await itemsOn(c.d.id)).length).toBe(0);
    expect((await prisma.collectionItem.findMany({ where: { userId: me.id } })).map((i) => i.pinId).sort()).toEqual([a.id, c.k.id].sort());
  });

  it('a bulk add of merged pins: approved ones as the kept pin, pending ones refused, no pin twice', async () => {
    const a = await makePin(submitter.id);
    const d = await makePin(submitter.id);
    const k = await makePin(submitter.id);
    const p = await makePin(submitter.id, 'PENDING');
    const q = await makePin(submitter.id, 'PENDING');
    expect((await settle(mergePins(d.id, k.id, staff.id))).ok).toBe(true);
    expect((await settle(mergePins(p.id, q.id, staff.id))).ok).toBe(true);

    signInAs(submitter);
    const res = await json(
      await addBulk(request('/api/collection/bulk', { method: 'POST', body: { kind: 'OWNED', pinIds: [a.id, d.id, p.id, k.id] } }))
    );
    expect(res.body).toEqual({ added: 2, already: 1, owned: 0, unavailable: 1, merged: 1, redirects: [{ from: d.id, to: k.id }] });
    expect((await prisma.collectionItem.findMany({ where: { userId: submitter.id, pinId: { in: [a.id, d.id, p.id, k.id, q.id] } } })).map((i) => i.pinId).sort())
      .toEqual([a.id, k.id].sort());
  });

  it('locks the requested pins in ascending order: a higher one is still free while it waits for a lower one', async () => {
    const made = [await makePin(submitter.id), await makePin(submitter.id)];
    const [low, high] = await ascending('Pin', made.map((p) => p.id));
    const me = await makeUser();
    signInAs(me);
    const release = await lockPinRows([low]);
    const adding = addBulk(request('/api/collection/bulk', { method: 'POST', body: { kind: 'OWNED', pinIds: [high, low] } }));
    await waitForWaiters(1);
    expect(await nowait(Prisma.sql`SELECT id FROM "Pin" WHERE id = ${high} FOR UPDATE NOWAIT`)).toBe('free');
    await release();
    expect((await json(await adding)).body).toMatchObject({ added: 2, unavailable: 0 });
  });
});

describe('other attachments while a pin is merged are refused', () => {
  it('adding photos (staff, approved pin): 409, no photo on the duplicate', async () => {
    const c = await mergeCase();
    signInAs(staff);
    const merge = await frozenMerge(c);
    const adding = addPhotos(
      request(`/api/pins/${c.d.id}/photos`, { method: 'POST', body: { photoUrls: ['https://res.cloudinary.com/test/image/upload/x.jpg'] } }),
      params(c.d.id)
    );
    expect((await merge.finish()).ok).toBe(true);
    expect((await adding).status).toBe(409);
    expect(await prisma.photo.count({ where: { pinId: c.d.id } })).toBe(0);
  });

  it('reporting (regular user): 404, no report on the duplicate', async () => {
    const c = await mergeCase();
    const me = await makeUser();
    signInAs(me);
    const merge = await frozenMerge(c);
    const reporting = reportPin(request(`/api/pins/${c.d.id}/report`, { method: 'POST', body: { reason: 'WRONG_INFO' } }), params(c.d.id));
    expect((await merge.finish()).ok).toBe(true);
    // A merged pin is hidden from regular users (canSeePin), so the check
    // under the lock answers "not found"
    expect((await reporting).status).toBe(404);
    expect(await prisma.report.count({ where: { pinId: c.d.id } })).toBe(0);
  });

  it('editing the pin: 409, unchanged', async () => {
    const c = await mergeCase();
    signInAs(staff);
    const merge = await frozenMerge(c);
    const editing = editPin(request(`/api/pins/${c.d.id}`, { method: 'PATCH', body: { title: 'Renamed during merge' } }), params(c.d.id));
    expect((await merge.finish()).ok).toBe(true);
    expect((await editing).status).toBe(409);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: c.d.id } })).title).toBe(c.d.title);
  });

  it('listing a copy for trade: refused, no listing', async () => {
    const c = await mergeCase();
    const me = await makeUser();
    const mine = await give(me.id, c.d.id);
    signInAs(me);
    const merge = await frozenMerge(c);
    const listing = listForTrade(request('/api/trade', { method: 'POST', body: { collectionItemId: mine.id } }));
    expect((await merge.finish()).ok).toBe(true);
    // The copy now belongs to the kept pin (409), or was combined into one (404)
    expect([404, 409]).toContain((await listing).status);
    expect(await prisma.tradeListing.count({ where: { collectionItem: { userId: me.id } } })).toBe(0);
  });

  it('making an offer that gives the duplicate: 409, no offer', async () => {
    const c = await mergeCase();
    const [me, them] = [await makeUser(), await makeUser()];
    await give(me.id, c.d.id);
    const x = await makePin(submitter.id);
    const theirs = await give(them.id, x.id);
    await prisma.tradeListing.create({ data: { collectionItemId: theirs.id, status: 'LISTED' } });
    const merge = await frozenMerge(c);
    const offering = settle(createOffer(me.id, createOfferSchema.parse({ toUserId: them.id, getPinIds: [x.id], givePinIds: [c.d.id] })));
    expect((await merge.finish()).ok).toBe(true);
    expect(await offering).toMatchObject({ ok: false, status: 409 });
    expect(await prisma.tradeOffer.count({ where: { fromUserId: me.id } })).toBe(0);
  });

  it('accepting an offer whose pin is merged meanwhile never leaves anything on the duplicate', async () => {
    const c = await mergeCase();
    const [me, them] = [await makeUser(), await makeUser()];
    await give(me.id, c.d.id);
    const x = await makePin(submitter.id);
    const theirs = await give(them.id, x.id);
    await prisma.tradeListing.create({ data: { collectionItemId: theirs.id, status: 'LISTED' } });
    const offer = await createOffer(me.id, createOfferSchema.parse({ toUserId: them.id, getPinIds: [x.id], givePinIds: [c.d.id] }));

    const merge = await frozenMerge(c);
    const accepting = settle(actOnOffer(them.id, offer.id, 'ACCEPT'));
    expect((await merge.finish()).ok).toBe(true);
    const accepted = await accepting;

    // The merge moved the offer to the kept pin; accepting then either goes
    // ahead on it (after starting again once) or is refused
    if (!accepted.ok) expect(accepted.status).toBe(409);
    const items = await prisma.tradeOfferItem.findMany({ where: { offerId: offer.id }, select: { pinId: true } });
    expect(items.map((i) => i.pinId)).not.toContain(c.d.id);
    expect(await itemsOn(c.d.id)).toEqual([]);
  });

  it('adding the duplicate to a set: 409, no link', async () => {
    const c = await mergeCase();
    const set = await makeSet({ pinIds: [] });
    signInAs(staff);
    const merge = await frozenMerge(c);
    const linking = addSetPins(request(`/api/lookup/sets/${set.id}/pins`, { method: 'POST', body: { pinIds: [c.d.id] } }), params(set.id));
    expect((await merge.finish()).ok).toBe(true);
    expect((await linking).status).toBe(409);
    expect(await prisma.pinOnSet.count({ where: { setId: set.id } })).toBe(0);
  });

  it('submitting a set with the duplicate: refused, no set', async () => {
    const c = await mergeCase();
    const a = await makePin(submitter.id);
    const name = `Race set ${c.d.id}`;
    signInAs(submitter);
    const merge = await frozenMerge(c);
    const submitting = submitSet(request('/api/sets', { method: 'POST', body: { name, year: 2020, pinIds: [a.id, c.d.id] } }));
    expect((await merge.finish()).ok).toBe(true);
    expect((await submitting).status).toBe(400);
    expect(await prisma.set.count({ where: { name } })).toBe(0);
  });

  it('editing a set to add the duplicate: refused, set unchanged', async () => {
    const c = await mergeCase();
    const a = await makePin(submitter.id);
    const set = await makeSet({ status: 'PENDING', createdById: submitter.id, pinIds: [a.id] });
    signInAs(submitter);
    const merge = await frozenMerge(c);
    const editing = editSet(
      request(`/api/sets/${set.id}`, { method: 'PATCH', body: { name: set.name, year: 2020, pinIds: [a.id, c.d.id] } }),
      params(set.id)
    );
    expect((await merge.finish()).ok).toBe(true);
    expect((await editing).status).toBe(400);
    expect((await prisma.pinOnSet.findMany({ where: { setId: set.id } })).map((l) => l.pinId)).toEqual([a.id]);
  });
});

describe('accepting a set fix while the set changes', () => {
  // The review reads the set, then locks its pins. Here it is held on the
  // lowest pin while the set gains a pin and the suggested pin is taken
  // down. The first attempt then finds a pin it hadn't locked and starts
  // again; the second attempt (seen queuing on that new pin, which the first
  // never locks) works the fix out again and refuses it: the pin it would
  // add is no longer public.
  it('starts again once, re-checks under the locks and refuses the now-invalid fix', async () => {
    const made = [await makePin(submitter.id), await makePin(submitter.id), await makePin(submitter.id)];
    const [a, b, x] = await ascending('Pin', made.map((p) => p.id)); // a < b < x
    const set = await makeSet({ status: 'APPROVED', pinIds: [a] });
    await prisma.set.update({ where: { id: set.id }, data: { year: 2020 } });

    // A user suggests adding b
    signInAs(await makeUser());
    const suggested = await suggestFix(
      request(`/api/sets/${set.id}/corrections`, {
        method: 'POST',
        body: { message: 'The back of the card lists another pin in this set.', name: set.name, year: 2020, pinIds: [a, b] },
      }),
      params(set.id)
    );
    expect(suggested.status).toBe(201);
    const correctionId = (await suggested.json()).id as string;

    // A moderator accepts it; the review queues on pin a
    signInAs(staff);
    const releaseA = await lockPinRows([a]);
    const reviewing = reviewFix(request(`/api/corrections/${correctionId}/review`, { method: 'POST', body: { action: 'ACCEPT' } }), params(correctionId));
    await waitForWaiters(1);

    // Meanwhile: the set gains pin x, and b is taken down
    await prisma.pinOnSet.create({ data: { setId: set.id, pinId: x, position: 2 } });
    await prisma.pin.update({ where: { id: b }, data: { status: 'REJECTED' } });

    // Hold x, then let the review go: only a second attempt ever locks x
    const releaseX = await lockPinRows([x]);
    await releaseA();
    await waitForWaiters(1);
    await releaseX();

    const res = await reviewing;
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/approved catalog pins/);

    // Nothing was applied: the fix is still waiting, the set is as the
    // concurrent change left it, and no history entry was written
    expect(await prisma.setCorrection.findUniqueOrThrow({ where: { id: correctionId } })).toMatchObject({
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
    });
    expect((await prisma.pinOnSet.findMany({ where: { setId: set.id }, orderBy: { position: 'asc' } })).map((l) => l.pinId)).toEqual([a, x]);
    expect(await prisma.setChange.count({ where: { setId: set.id, kind: 'CORRECTION_ACCEPTED' } })).toBe(0);
  });
});
