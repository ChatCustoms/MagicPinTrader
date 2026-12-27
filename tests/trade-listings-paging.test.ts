// GET /api/trade a page at a time (N4): { listings, nextCursor, counts },
// newest first with ties broken by id, 50 per page by default and at most
// 100. Walking every page returns each listing exactly once; hidden pins
// never show up in the listings, the counts or through the cursor.
import { describe, expect, it } from 'vitest';
import type { PinStatus, TradeListingStatus } from '@prisma/client';
import { GET as listListings } from '@/app/api/trade/route';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeUser, request, signInAs } from './helpers';

type Row = { id: string; status: TradeListingStatus; createdAt: string; pin: { id: string; title: string } };
type Page = { listings: Row[]; nextCursor: string | null; counts: Record<TradeListingStatus, number> };

const get = (qs: string) => listListings(request(`/api/trade${qs}`));
const page = async (qs: string): Promise<Page> => {
  const res = await get(qs);
  expect(res.status).toBe(200);
  return res.json();
};

// Follows nextCursor to the end; returns every page
async function walk(qs: string): Promise<Page[]> {
  const pages: Page[] = [];
  let cursor: string | null = null;
  do {
    const sep = qs ? '&' : '?';
    pages.push(await page(cursor ? `${qs}${sep}cursor=${encodeURIComponent(cursor)}` : qs));
    cursor = pages[pages.length - 1].nextCursor;
    if (pages.length > 100) throw new Error('Too many pages');
  } while (cursor);
  return pages;
}

async function listing(ownerId: string, opts: { status?: TradeListingStatus; createdAt?: Date; pinStatus?: PinStatus } = {}) {
  const pin = await makePin(ownerId, opts.pinStatus ?? 'APPROVED');
  const item = await give(ownerId, pin.id);
  const row = await prisma.tradeListing.create({
    data: { collectionItemId: item.id, status: opts.status ?? 'LISTED', ...(opts.createdAt && { createdAt: opts.createdAt }) },
  });
  return { ...row, pin };
}

const cursorOf = (createdAt: string, id: string) => Buffer.from(JSON.stringify([createdAt, id])).toString('base64url');

describe('trade listings, a page at a time', async () => {
  const viewer = await makeUser();

  it('50 per page by default; up to 100 when asked', async () => {
    const lister = await makeUser();
    for (let i = 0; i < 51; i++) await listing(lister.id);
    signInAs(viewer);

    const first = await page(`?userId=${lister.id}`);
    expect(first.listings).toHaveLength(50);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(first.counts).toEqual({ LISTED: 51, PENDING: 0, TRADED: 0 });

    const big = await page(`?userId=${lister.id}&limit=100`);
    expect(big.listings).toHaveLength(51);
    expect(big.nextCursor).toBeNull();
    expect((await get(`?userId=${lister.id}&limit=101`)).status).toBe(400);
  });

  it('every page together: each listing once, newest first, ties by id', async () => {
    const lister = await makeUser();
    const base = Date.now() - 60_000;
    const same = new Date(base + 1_000); // four listings share this timestamp
    const made = [
      await listing(lister.id, { createdAt: new Date(base) }),
      ...(await Promise.all([1, 2, 3, 4].map(() => listing(lister.id, { createdAt: same })))),
      await listing(lister.id, { createdAt: new Date(base + 2_000) }),
      await listing(lister.id, { createdAt: new Date(base + 3_000), status: 'TRADED' }),
    ];
    signInAs(viewer);

    const expected = [...made]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .map((l) => l.id);
    for (const limit of [1, 2, 3]) {
      const pages = await walk(`?userId=${lister.id}&limit=${limit}`);
      const ids = pages.flatMap((p) => p.listings.map((l) => l.id));
      expect(ids).toEqual(expected); // none repeated, none skipped, in order
      expect(pages.every((p) => p.listings.length <= limit)).toBe(true);
      expect(pages[pages.length - 1].nextCursor).toBeNull();
    }
  });

  it('the status filter applies on the server, page by page; counts cover every status', async () => {
    const lister = await makeUser();
    const listed = [await listing(lister.id), await listing(lister.id), await listing(lister.id)];
    const pending = await listing(lister.id, { status: 'PENDING' });
    await listing(lister.id, { status: 'TRADED' });
    signInAs(viewer);

    const pendingPage = await page(`?userId=${lister.id}&status=PENDING`);
    expect(pendingPage.listings.map((l) => l.id)).toEqual([pending.id]);
    expect(pendingPage.counts).toEqual({ LISTED: 3, PENDING: 1, TRADED: 1 });

    const listedPages = await walk(`?userId=${lister.id}&status=LISTED&limit=2`);
    expect(listedPages).toHaveLength(2);
    const ids = listedPages.flatMap((p) => p.listings.map((l) => l.id));
    expect(new Set(ids)).toEqual(new Set(listed.map((l) => l.id)));
    expect(listedPages.flatMap((p) => p.listings).every((l) => l.status === 'LISTED')).toBe(true);
  });

  it('a pin the viewer may not see is in no page, no count and not reachable by cursor', async () => {
    const lister = await makeUser();
    const shown = [await listing(lister.id), await listing(lister.id)];
    // A pin still waiting for moderation: only its submitter (and staff) can see it
    const hidden = await listing(lister.id, { pinStatus: 'PENDING' });
    signInAs(viewer);

    for (const limit of [1, 50]) {
      const pages = await walk(`?userId=${lister.id}&limit=${limit}`);
      const ids = pages.flatMap((p) => p.listings.map((l) => l.id));
      expect(new Set(ids)).toEqual(new Set(shown.map((l) => l.id)));
      for (const p of pages) {
        expect(p.counts).toEqual({ LISTED: 2, PENDING: 0, TRADED: 0 });
        expect(JSON.stringify(p)).not.toContain(hidden.pin.title);
        expect(JSON.stringify(p)).not.toContain(hidden.id);
      }
    }

    // The cursor is never looked up: one naming the hidden listing reads
    // the same as one naming a listing that doesn't exist
    const at = hidden.createdAt.toISOString();
    const viaHidden = await page(`?userId=${lister.id}&cursor=${cursorOf(at, hidden.id)}`);
    const viaMadeUp = await page(`?userId=${lister.id}&cursor=${cursorOf(at, hidden.id.replace(/.$/, (c) => (c === 'z' ? 'y' : 'z')))}`);
    expect(viaHidden.listings.map((l) => l.id)).toEqual(viaMadeUp.listings.map((l) => l.id));
    expect(viaHidden.counts).toEqual(viaMadeUp.counts);
    expect(JSON.stringify(viaHidden)).not.toContain(hidden.id);

    // Its submitter still sees it, as before
    signInAs(lister);
    const own = await page(`?userId=${lister.id}`);
    expect(own.listings.map((l) => l.id)).toContain(hidden.id);
    expect(own.counts.LISTED).toBe(3);
  });

  it('bad parameters get a 400; an empty one reads as absent; signed out gets a 401', async () => {
    signInAs(viewer);
    const bad = [
      '?status=SOLD',
      '?status=listed',
      '?limit=0',
      '?limit=101',
      '?limit=abc',
      '?limit=1.5',
      '?cursor=not-a-cursor',
      `?cursor=${Buffer.from(JSON.stringify({ a: 1 })).toString('base64url')}`,
      `?cursor=${cursorOf('yesterday', 'x')}`,
      `?cursor=${cursorOf(new Date().toISOString(), '')}`,
      `?cursor=${'a'.repeat(201)}`,
      `?userId=${'u'.repeat(101)}`,
    ];
    for (const qs of bad) {
      const res = await get(qs);
      expect(res.status, qs).toBe(400);
      expect((await res.json()).error, qs).toEqual(expect.any(String));
    }
    expect((await get('?status=&cursor=&limit=')).status).toBe(200);

    signInAs(null);
    expect((await get('')).status).toBe(401);
  });
});
