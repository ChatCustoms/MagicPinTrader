// The daily "new trade matches" email (F20): whoever has waited longest goes
// first, overlapping runs email each user once, and an email held back by a
// cap or a failure doesn't move the user's start point, so the same listings
// go out next time. Uses the real database and rate limiter; only the email
// sender is mocked.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email')>()),
  sendTradeEmail: vi.fn(),
}));

import { sendTradeEmail } from '@/lib/email';
import { rateLimit } from '@/lib/rate-limit';
import { sendMatchDigests } from '@/lib/trade-alerts';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeUser } from './helpers';

const HOUR = 60 * 60 * 1000;
const DAY_SECONDS = 24 * 60 * 60;
const savedKey = process.env.RESEND_API_KEY;

// Waits until n database sessions are blocked on a lock while updating a
// user. It polls an observable state (pg_stat_activity), so nothing depends
// on how long a step takes; it gives up after about 5 seconds.
async function waitForUserUpdateWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query ILIKE 'UPDATE%"User"%'`;
    if (waiting >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Expected ${n} user updates waiting on a lock`);
}

// An opted-in trader whose last digest looked for listings up to `sentAt`
async function digestUser(sentAt: Date | null) {
  const user = await makeUser();
  return prisma.user.update({ where: { id: user.id }, data: { matchDigest: true, matchDigestSentAt: sentAt } });
}

// A new listing by someone else of a pin on this user's wishlist
const lister = await makeUser();
async function newMatch(userId: string) {
  const pin = await makePin(lister.id);
  await give(userId, pin.id, 'WISHLIST');
  const item = await give(lister.id, pin.id);
  await prisma.tradeListing.create({ data: { collectionItemId: item.id } });
  return pin;
}

const sentAtOf = async (id: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id }, select: { matchDigestSentAt: true } })).matchDigestSentAt;
const emailsTo = (email: string) => vi.mocked(sendTradeEmail).mock.calls.filter((c) => c[0] === email);

// Uses up a daily cap, leaving `left` emails. Caps count per UTC day, so a
// test that happens to run across midnight UTC can fail falsely (the run
// would land in a fresh window); rerun it if that ever happens.
async function fillCap(bucket: 'alert-all' | 'alert-to', id: string, limit: number, left: number) {
  await rateLimit(bucket, id, limit, DAY_SECONDS);
  await prisma.rateLimit.updateMany({ where: { key: { startsWith: `${bucket}:` } }, data: { count: limit - left } });
}

beforeEach(async () => {
  process.env.RESEND_API_KEY = 'test-key'; // never used: the sender is mocked
  vi.mocked(sendTradeEmail).mockReset();
  // Only this file's traders get digests, and today's alert counters start empty
  await prisma.user.updateMany({ data: { matchDigest: false } });
  await prisma.rateLimit.deleteMany({ where: { key: { startsWith: 'alert-' } } });
});

afterAll(() => {
  if (savedKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = savedKey;
});

describe('daily trade match email', () => {
  it('emails new matches once: the next run sends only what is new', async () => {
    const user = await digestUser(new Date(Date.now() - 2 * HOUR));
    const first = await newMatch(user.id);
    expect(await sendMatchDigests()).toBe(1);
    expect(emailsTo(user.email)).toHaveLength(1);
    expect(emailsTo(user.email)[0][3][0]).toContain(first.title);

    const second = await newMatch(user.id);
    expect(await sendMatchDigests()).toBe(1);
    const latest = emailsTo(user.email)[1][3][0];
    expect(latest).toContain(second.title);
    expect(latest).not.toContain(first.title);

    expect(await sendMatchDigests()).toBe(0); // nothing new
    expect(emailsTo(user.email)).toHaveLength(2);
  });

  it('whoever has waited longest goes first, ties by id; the rest are first next time', async () => {
    const t = Date.now() - 10 * HOUR;
    const never = await digestUser(null);
    const oldest = await digestUser(new Date(t));
    const tieA = await digestUser(new Date(t + HOUR));
    const tieB = await digestUser(new Date(t + HOUR));
    const newest = await digestUser(new Date(t + 2 * HOUR));
    const [lowTie, highTie] = [tieA, tieB].sort((a, b) => (a.id < b.id ? -1 : 1));
    const before = new Map([never, oldest, lowTie, highTie, newest].map((u) => [u.id, u.matchDigestSentAt]));
    const moved = async (u: { id: string }) => (await sentAtOf(u.id))?.getTime() !== before.get(u.id)?.getTime();

    await sendMatchDigests({ limit: 3 });
    expect([await moved(never), await moved(oldest), await moved(lowTie)]).toEqual([true, true, true]);
    expect([await moved(highTie), await moved(newest)]).toEqual([false, false]);

    // Next run: the two left out are now the longest waiting
    await sendMatchDigests({ limit: 2 });
    expect([await moved(highTie), await moved(newest)]).toEqual([true, true]);
  });

  it('two overlapping runs email each user once', async () => {
    const user = await digestUser(new Date(Date.now() - 2 * HOUR));
    await newMatch(user.id);

    // Lock the user's row: both runs read the user and the listings (plain
    // reads aren't blocked), then both claims wait on this lock
    let release!: () => void;
    let locked!: () => void;
    const released = new Promise<void>((r) => (release = r));
    const isLocked = new Promise<void>((r) => (locked = r));
    const lock = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 15_000 }
    );
    await isLocked;

    const runs = Promise.all([sendMatchDigests(), sendMatchDigests()]);
    await waitForUserUpdateWaiters(2);
    release();
    await lock;

    const results = await runs;
    expect(results.sort()).toEqual([0, 1]);
    expect(emailsTo(user.email)).toHaveLength(1);
  });

  it('a failed email does not move the start point; the same listings go out next time', async () => {
    const start = new Date(Date.now() - 2 * HOUR);
    const user = await digestUser(start);
    const pin = await newMatch(user.id);
    vi.mocked(sendTradeEmail).mockRejectedValueOnce(new Error('provider down'));

    expect(await sendMatchDigests()).toBe(0);
    expect(await sentAtOf(user.id)).toEqual(start);

    expect(await sendMatchDigests()).toBe(1);
    const sent = emailsTo(user.email);
    expect(sent).toHaveLength(2); // the failed attempt, then the retry
    expect(sent[1][3][0]).toContain(pin.title);
    expect((await sentAtOf(user.id))!.getTime()).toBeGreaterThan(start.getTime());
  });

  it('sends nothing in a Vercel Preview, even with a key, and keeps the start point', async () => {
    const start = new Date(Date.now() - 2 * HOUR);
    const user = await digestUser(start);
    await newMatch(user.id);
    process.env.VERCEL_ENV = 'preview';
    try {
      expect(await sendMatchDigests()).toBe(0);
    } finally {
      delete process.env.VERCEL_ENV;
    }
    expect(emailsTo(user.email)).toHaveLength(0);
    expect(await sentAtOf(user.id)).toEqual(start);
    expect(await prisma.rateLimit.count({ where: { key: { startsWith: 'alert-' } } })).toBe(0);
    // Where email can be sent, the same listings go out
    expect(await sendMatchDigests()).toBe(1);
  });

  it('changes nobody in a Vercel Preview, even a user with no new matches', async () => {
    const start = new Date(Date.now() - 2 * HOUR);
    const user = await digestUser(start); // digest on, nothing new since `start`
    const users = () => prisma.user.findMany({ select: { id: true, matchDigestSentAt: true, updatedAt: true }, orderBy: { id: 'asc' } });
    const before = await users();
    process.env.VERCEL_ENV = 'preview';
    try {
      expect(await sendMatchDigests()).toBe(0);
    } finally {
      delete process.env.VERCEL_ENV;
    }
    expect(await sentAtOf(user.id)).toEqual(start);
    expect(await users()).toEqual(before); // no user record written at all
    expect(sendTradeEmail).not.toHaveBeenCalled();
    expect(await prisma.rateLimit.count({ where: { key: { startsWith: 'alert-' } } })).toBe(0);
    // Where email can be sent, a run with nothing new moves the start point on as before
    expect(await sendMatchDigests()).toBe(0);
    expect((await sentAtOf(user.id))!.getTime()).toBeGreaterThan(start.getTime());
  });

  it('with no key, changes nobody either', async () => {
    const start = new Date(Date.now() - 2 * HOUR);
    const user = await digestUser(start);
    await newMatch(user.id);
    delete process.env.RESEND_API_KEY; // beforeEach sets it again
    expect(await sendMatchDigests()).toBe(0);
    expect(await sentAtOf(user.id)).toEqual(start);
    expect(sendTradeEmail).not.toHaveBeenCalled();
  });

  it('a user over their own daily cap keeps their start point, and the run carries on', async () => {
    const capped = await digestUser(new Date(Date.now() - 3 * HOUR));
    const next = await digestUser(new Date(Date.now() - 2 * HOUR));
    await newMatch(capped.id);
    await newMatch(next.id);
    await fillCap('alert-to', capped.id, 20, 0);

    expect(await sendMatchDigests()).toBe(1);
    expect(emailsTo(capped.email)).toHaveLength(0);
    expect(await sentAtOf(capped.id)).toEqual(capped.matchDigestSentAt);
    expect(emailsTo(next.email)).toHaveLength(1);
  });

  it('stops at the site-wide daily cap; those not emailed keep their start point', async () => {
    const t = Date.now() - 5 * HOUR;
    const a = await digestUser(new Date(t));
    const b = await digestUser(new Date(t + HOUR));
    const c = await digestUser(new Date(t + 2 * HOUR));
    for (const u of [a, b, c]) await newMatch(u.id);
    await fillCap('alert-all', 'site', 80, 1); // room for one more today

    expect(await sendMatchDigests()).toBe(1);
    expect(emailsTo(a.email)).toHaveLength(1);
    expect(await sentAtOf(b.id)).toEqual(b.matchDigestSentAt);
    expect(await sentAtOf(c.id)).toEqual(c.matchDigestSentAt);
    // The run stopped at b: c's per-person counter was never touched
    expect(await prisma.rateLimit.count({ where: { key: { startsWith: 'alert-to:' } } })).toBe(2);

    // Tomorrow (counters cleared), b and c are first in line
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: 'alert-' } } });
    expect(await sendMatchDigests()).toBe(2);
    expect(emailsTo(b.email)).toHaveLength(1);
    expect(emailsTo(c.email)).toHaveLength(1);
  });

  it('skips a user who switched the digest off, and one without a confirmed email', async () => {
    const off = await digestUser(new Date(Date.now() - 2 * HOUR));
    await newMatch(off.id);
    await prisma.user.update({ where: { id: off.id }, data: { matchDigest: false } });
    const unconfirmed = await digestUser(new Date(Date.now() - 2 * HOUR));
    await newMatch(unconfirmed.id);
    await prisma.user.update({ where: { id: unconfirmed.id }, data: { emailVerifiedAt: null } });

    expect(await sendMatchDigests()).toBe(0);
    expect(vi.mocked(sendTradeEmail)).not.toHaveBeenCalled();
  });
});
