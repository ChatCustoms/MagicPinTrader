// Staff-only fields stay out of ordinary API responses (P0 fix).
//
// A pin row holds the moderator's note, who moderated it and when, and who
// submitted it; a photo row who uploaded it; a set row its moderation
// details and contributor's account id. Collectors and signed-out visitors
// must never get these; staff keep them where they moderate. Every check
// here reads the real JSON a route returns.
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { GET as getPin } from '@/app/api/pins/[id]/route';
import { GET as listPins } from '@/app/api/pins/route';
import { GET as publicPins } from '@/app/api/pins/public/route';
import { GET as moderationQueue } from '@/app/api/pins/moderate/route';
import { GET as listListings } from '@/app/api/trade/route';
import { GET as tradeMatches } from '@/app/api/trade/matches/route';
import { GET as listCollection } from '@/app/api/collection/route';
import { GET as setPins } from '@/app/api/lookup/sets/[id]/pins/route';
import * as lookupSetsRoute from '@/app/api/lookup/sets/route';

const listSets = lookupSetsRoute.GET;
import { GET as getSet } from '@/app/api/sets/[id]/route';
import { publicPin } from '@/lib/pin-response';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

// Keys that must not appear anywhere in an ordinary response
const STAFF_ONLY_KEYS = ['moderationNotes', 'moderatedById', 'moderatedAt', 'createdById', 'createdBy', 'moderatedBy', 'uploadedById'];

// Every key used anywhere in a JSON value
function keysIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysIn(v, found));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      found.add(k);
      keysIn(v, found);
    }
  }
  return found;
}

// A trader as other traders see them: name, month joined, completed trades
// (no email or exact sign-up time; see src/lib/trader.ts)
const asTrader = (u: { id: string; name: string | null; createdAt: Date }) => ({
  id: u.id,
  name: u.name,
  memberSince: u.createdAt.toISOString().slice(0, 7),
  completedTrades: 0,
});

describe('staff-only fields in ordinary responses', async () => {
  const t = randomUUID().slice(0, 8);
  const submitter = await makeUser();
  const staff = await makeUser('MODERATOR');
  const viewer = await makeUser();
  const lister = await makeUser();
  const note = `SECRET-NOTE-${t}`;

  const pin = await makePin(submitter.id, 'APPROVED');
  await prisma.pin.update({
    where: { id: pin.id },
    data: { moderationNotes: note, moderatedById: staff.id, moderatedAt: new Date() },
  });
  await prisma.photo.create({ data: { pinId: pin.id, url: `https://example.test/${t}.jpg`, uploadedById: submitter.id } });
  const set = await makeSet({ pinIds: [pin.id] });
  const item = await give(lister.id, pin.id);
  const listing = await prisma.tradeListing.create({ data: { collectionItemId: item.id } });
  await give(viewer.id, pin.id, 'WISHLIST');

  // No staff-only key, note, or staff/submitter account id anywhere
  function expectClean(json: unknown) {
    const keys = keysIn(json);
    for (const k of STAFF_ONLY_KEYS) expect(keys.has(k), `response contains "${k}"`).toBe(false);
    const text = JSON.stringify(json);
    expect(text).not.toContain(note);
    expect(text).not.toContain(staff.id);
    expect(text).not.toContain(submitter.id);
  }

  it('pin detail: no moderation note, moderator or submitter; still has what the page uses', async () => {
    signInAs(viewer);
    const res = await getPin(request('/x'), params(pin.id));
    expect(res.status).toBe(200);
    const json = await res.json();
    expectClean(json);
    expect(json).toMatchObject({ id: pin.id, title: pin.title, status: 'APPROVED', canEdit: false, isStaff: false });
    expect(json.photos[0].url).toBe(`https://example.test/${t}.jpg`);
    expect(json.myItems.map((i: { kind: string }) => i.kind)).toEqual(['WISHLIST']);
    expect(json.tradeListings[0].user).toEqual(asTrader(lister));
    expect(json.sets.map((s: { set: { id: string } }) => s.set.id)).toEqual([set.id]);
  });

  it('pin list: the same', async () => {
    signInAs(viewer);
    const json = await (await listPins(request(`/api/pins?search=${encodeURIComponent(pin.title)}`))).json();
    const found = json.pins.find((p: { id: string }) => p.id === pin.id);
    expect(found).toBeDefined();
    expectClean(json);
    expect(found.myItems.map((i: { kind: string }) => i.kind)).toEqual(['WISHLIST']);
  });

  it('trade listings and trade matches: the same', async () => {
    signInAs(viewer);
    const body = await (await listListings(request(`/api/trade?userId=${lister.id}`))).json();
    const mine = body.listings.find((l: { id: string }) => l.id === listing.id);
    expect(mine.pin.id).toBe(pin.id);
    expect(mine.user).toEqual(asTrader(lister));
    expectClean(body); // listings, cursor and counts

    const matches = await (await tradeMatches()).json();
    expect(matches.haveWhatYouWant.map((l: { id: string }) => l.id)).toContain(listing.id);
    expectClean(matches);
  });

  it('collection and set pin lists: the same', async () => {
    signInAs(lister);
    const collection = await (await listCollection(request('/api/collection?kind=OWNED'))).json();
    expect(collection.items.map((i: { pin: { id: string } }) => i.pin.id)).toContain(pin.id);
    expectClean(collection);

    signInAs(viewer);
    const inSet = await (await setPins(request('/x'), params(set.id))).json();
    expect(inSet.map((p: { id: string }) => p.id)).toEqual([pin.id]);
    expectClean(inSet);
  });

  it('signed out: the public pin list is clean and the others refuse', async () => {
    signInAs(null);
    const json = await (await publicPins(request(`/api/pins/public?search=${encodeURIComponent(pin.title)}`))).json();
    expect(json.pins.map((p: { id: string }) => p.id)).toContain(pin.id);
    expectClean(json);
    expect((await getPin(request('/x'), params(pin.id))).status).toBe(401);
    expect((await listPins(request('/api/pins'))).status).toBe(401);
    expect((await listListings(request('/api/trade'))).status).toBe(401);
  });

  it('a submitter doesn\'t get them on their own pending pin either, but can still edit it', async () => {
    const own = await makePin(submitter.id, 'PENDING');
    await prisma.pin.update({ where: { id: own.id }, data: { moderationNotes: note } });
    signInAs(submitter);
    const json = await (await getPin(request('/x'), params(own.id))).json();
    expect(json.canEdit).toBe(true);
    expect(json.status).toBe('PENDING');
    expect(json).not.toHaveProperty('moderationNotes');
    expect(json).not.toHaveProperty('createdById');
    expect(json).not.toHaveProperty('createdBy');
  });

  it('staff keep the moderation details on the pin and in the moderation queue', async () => {
    signInAs(staff);
    const json = await (await getPin(request('/x'), params(pin.id))).json();
    expect(json.moderationNotes).toBe(note);
    expect(json.createdById).toBe(submitter.id);
    expect(json.createdBy).toEqual({ id: submitter.id, name: submitter.name });
    expect(json.isStaff).toBe(true);

    // The queue lists oldest first, a page at a time: put this pin on page one
    await prisma.pin.update({ where: { id: pin.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z') } });
    const queue = await (await moderationQueue(request('/api/pins/moderate?status=APPROVED&limit=100'))).json();
    const queued = queue.pins.find((p: { id: string }) => p.id === pin.id);
    expect(queued?.moderationNotes).toBe(note);
    expect(queued?.createdBy.name).toBe(submitter.name);
  });

  it('a future pin column stays out unless it is allowed on purpose', () => {
    const shaped = publicPin({ id: 'p', title: 'T', someNewColumn: 'x', photos: [{ id: 'f', url: 'u', uploadedById: 'u1', exif: 'x' }] });
    expect(shaped).toEqual({ id: 'p', title: 'T', photos: [{ id: 'f', url: 'u' }] });
  });
});

describe('set moderation details and contributor id', async () => {
  const contributor = await makeUser();
  const staff = await makeUser('ADMIN');
  const other = await makeUser();
  const note = `SET-NOTE-${randomUUID().slice(0, 8)}`;
  const set = await makeSet({ createdById: contributor.id });
  await prisma.set.update({ where: { id: set.id }, data: { moderationNotes: note, moderatedById: staff.id, moderatedAt: new Date() } });

  const setKeys = ['moderationNotes', 'moderatedById', 'moderatedAt', 'createdById'];

  it('other users don\'t get them: set page or set list', async () => {
    signInAs(other);
    const page = await (await getSet(request('/x'), params(set.id))).json();
    for (const k of setKeys) expect(page).not.toHaveProperty(k);
    expect(page.contributor).toBe(contributor.name); // display name only, as before
    expect(page.isMine).toBe(false);

    const list = await (await listSets(request(`/api/lookup/sets?search=${encodeURIComponent(set.name)}`))).json();
    const listed = list.find((s: { id: string }) => s.id === set.id);
    for (const k of setKeys) expect(listed).not.toHaveProperty(k);
  });

  it('the old "create a set" route is gone (sets are created through /api/sets)', () => {
    // Next.js answers a method the route doesn't export with 405 Method Not Allowed
    expect(Object.keys(lookupSetsRoute)).toEqual(['GET']);
  });

  it('the contributor and staff still get them', async () => {
    for (const who of [contributor, staff]) {
      signInAs(who);
      const page = await (await getSet(request('/x'), params(set.id))).json();
      expect(page.moderationNotes).toBe(note);
      expect(page.createdById).toBe(contributor.id);
    }
  });
});
