// Acquisition analytics against the database: attribution saved at sign-up,
// milestones read from existing records, and the admin-only report.
import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeUser, request, signInAs } from './helpers';

// Work the route hands to after() runs only when the test asks for it
const afterQueue: (() => unknown)[] = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn((task: () => unknown) => void afterQueue.push(task)),
}));
async function runAfter() {
  while (afterQueue.length) await afterQueue.shift()!();
}

// The emailed sign-up link, caught instead of sent
const sentLinks = new Map<string, string>();
vi.mock('@/lib/email', () => ({
  sendVerificationEmail: vi.fn(async (email: string, token: string) => void sentLinks.set(email, token)),
  sendAlreadyRegisteredEmail: vi.fn(),
}));

// Many sign-ups from one test "network": don't hit the per-IP limit
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  rateLimit: vi.fn(async () => ({ ok: true, retryAfterSeconds: 0 })),
}));

const { POST: register } = await import('@/app/api/auth/register/route');
const { POST: verify } = await import('@/app/api/auth/verify-email/route');
const { GET: analytics } = await import('@/app/api/admin/analytics/route');
const { buildReport, recordAttribution } = await import('@/lib/acquisition-analytics');

const tag = () => randomUUID().slice(0, 8);

async function signUp(body: Record<string, unknown>) {
  const email = `signup-${tag()}@example.test`;
  const res = await register(request('/api/auth/register', { method: 'POST', body: { name: 'New Collector', email, password: 'password123', ...body } }));
  await runAfter();
  const user = await prisma.user.findUnique({ where: { email }, include: { attribution: true } });
  return { res, email, user };
}

beforeEach(() => {
  afterQueue.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('attribution at sign-up', () => {
  it('saves the cleaned sign-up attribution with the new account', async () => {
    const source = `reddit-${tag()}`;
    const { res, user } = await signUp({
      attribution: {
        referrerHost: 'www.reddit.com',
        utmSource: source.toUpperCase(),
        utmMedium: 'Social',
        utmCampaign: 'launch',
        utmContent: 'Post-3',
        heardFrom: 'reddit',
      },
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain(source);
    expect(user?.attribution).toMatchObject({
      referrerHost: 'reddit.com',
      utmSource: source,
      utmMedium: 'social',
      utmCampaign: 'launch',
      utmContent: 'post-3',
      heardFrom: 'reddit',
    });
  });

  it('keeps the first attribution when an unconfirmed address signs up again', async () => {
    const first = await signUp({ attribution: { utmSource: 'first' } });
    await register(
      request('/api/auth/register', {
        method: 'POST',
        body: { name: 'Again', email: first.email, password: 'password456', attribution: { utmSource: 'second' } },
      })
    );
    await runAfter();
    const row = await prisma.userAttribution.findUnique({ where: { userId: first.user!.id } });
    expect(row?.utmSource).toBe('first');
  });

  it('saves nothing for a confirmed address signing up again', async () => {
    const existing = await makeUser();
    const res = await register(
      request('/api/auth/register', { method: 'POST', body: { name: 'X', email: existing.email, password: 'password123', attribution: { utmSource: 'x' } } })
    );
    await runAfter();
    expect(res.status).toBe(200);
    expect(await prisma.userAttribution.findUnique({ where: { userId: existing.id } })).toBeNull();
  });

  it('with no attribution, the account still gets an empty record ("no tag or referrer")', async () => {
    const { res, user } = await signUp({});
    expect(res.status).toBe(200);
    expect(user?.attribution).toMatchObject({ referrerHost: null, utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, heardFrom: null });
  });

  it('malformed attribution never blocks sign-up', async () => {
    for (const attribution of ['a string', 42, ['x'], null, { utmSource: { $gt: '' }, heardFrom: 'free text', referrerHost: 'x'.repeat(5000) }]) {
      const { res, user } = await signUp({ attribution });
      expect(res.status).toBe(200);
      expect(user).not.toBeNull();
      // Nothing usable: an empty record, not garbage
      expect(user?.attribution).toMatchObject({ utmSource: null, heardFrom: null, referrerHost: null });
    }
  });

  it('a database failure while saving attribution does not break sign-up', async () => {
    vi.spyOn(prisma.userAttribution, 'createMany').mockRejectedValueOnce(new Error('database is down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, user } = await signUp({ attribution: { utmSource: 'will-fail' } });
    expect(res.status).toBe(200);
    expect(user).not.toBeNull();
    expect(user?.attribution).toBeNull();
  });

  it('recordAttribution reports failure instead of throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      recordAttribution('no-such-user', { referrerHost: 'a.com', utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, heardFrom: null })
    ).resolves.toBe(false);
  });
});

describe('milestones from existing records', () => {
  it('email verification shows up once the link is used', async () => {
    const source = `verify-${tag()}`;
    const { email, user } = await signUp({ attribution: { utmSource: source } });
    const find = async () => (await buildReport('7d')).sources.find((s) => s.source === source);
    expect(await find()).toMatchObject({ registered: 1, verified: 0 });

    const res = await verify(request('/api/auth/verify-email', { method: 'POST', body: { token: sentLinks.get(email) } }));
    expect(res.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: user!.id } }))?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(await find()).toMatchObject({ registered: 1, verified: 1 });
  });

  it('first pin, returning and first trade are each counted once per user', async () => {
    const source = `pins-${tag()}`;
    const { user } = await signUp({ attribution: { utmSource: source } });
    await prisma.user.update({ where: { id: user!.id }, data: { emailVerifiedAt: new Date() } });
    const other = await makeUser();
    const pins = await Promise.all([1, 2, 3].map(() => makePin(other.id)));

    const find = async () => (await buildReport('7d')).sources.find((s) => s.source === source)!;
    expect(await find()).toMatchObject({ addedPin: 0, returning: 0, initiatedTrade: 0 });

    // Three pins on one day: one user with a first pin, not yet "came back"
    for (const pin of pins) await give(user!.id, pin.id);
    expect(await find()).toMatchObject({ addedPin: 1, returning: 0 });

    // A pin added on another day: came back
    await prisma.collectionItem.updateMany({ where: { userId: user!.id, pinId: pins[0].id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await find()).toMatchObject({ addedPin: 1, returning: 1 });

    // A counter-offer doesn't count as starting a trade; an offer they send does
    const offer = await prisma.tradeOffer.create({ data: { fromUserId: other.id, toUserId: user!.id } });
    await prisma.tradeOffer.create({ data: { fromUserId: user!.id, toUserId: other.id, counterOfId: offer.id } });
    expect((await find()).initiatedTrade).toBe(0);
    await prisma.tradeOffer.create({ data: { fromUserId: user!.id, toUserId: other.id } });
    await prisma.tradeOffer.create({ data: { fromUserId: user!.id, toUserId: other.id } });
    expect(await find()).toMatchObject({ registered: 1, verified: 1, addedPin: 1, returning: 1, initiatedTrade: 1 });
  });

  it('the range selects accounts by when they registered', async () => {
    const source = `old-${tag()}`;
    const { user } = await signUp({ attribution: { utmSource: source } });
    await prisma.user.update({ where: { id: user!.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    const has = async (range: '7d' | '30d' | '90d' | 'all') => (await buildReport(range)).sources.some((s) => s.source === source);
    expect(await has('30d')).toBe(false);
    expect(await has('90d')).toBe(true);
    expect(await has('all')).toBe(true);
  });

  it('tells accounts from before tracking apart from new sign-ups with no tag or referrer', async () => {
    const before = await buildReport('7d');
    await makeUser(); // created directly, like an account from before tracking: no record
    await signUp({}); // a new sign-up with nothing to report
    await signUp({ attribution: { heardFrom: 'friend' } });
    const after = await buildReport('7d');
    expect(after.channels.unknown.registered - before.channels.unknown.registered).toBe(1);
    expect(after.channels.none.registered - before.channels.none.registered).toBe(2);
    const answered = (r: typeof after, answer: string) => r.heardFrom.find((h) => h.answer === answer)?.registered ?? 0;
    expect(answered(after, 'friend') - answered(before, 'friend')).toBe(1);
    expect(answered(after, 'not_answered') - answered(before, 'not_answered')).toBe(1);
  });

  it('leaves staff accounts out', async () => {
    const before = await buildReport('7d');
    await makeUser('ADMIN');
    await makeUser('MODERATOR');
    const after = await buildReport('7d');
    expect(after.totals.registered).toBe(before.totals.registered);
    expect(after.staffExcluded).toBe(before.staffExcluded + 2);
  });
});

describe('admin analytics route', () => {
  it('needs an admin', async () => {
    signInAs(null);
    expect((await analytics(request('/api/admin/analytics'))).status).toBe(401);
    for (const role of ['USER', 'MODERATOR'] as const) {
      signInAs(await makeUser(role));
      expect((await analytics(request('/api/admin/analytics'))).status).toBe(403);
    }
  });

  it('answers admins with counts only: no emails, names or ids', async () => {
    const { email, user } = await signUp({ attribution: { utmSource: `privacy-${tag()}` } });
    signInAs(await makeUser('ADMIN'));
    const res = await analytics(request('/api/admin/analytics?range=all'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const text = await res.text();
    expect(text).not.toContain(email);
    expect(text).not.toContain(user!.id);
    expect(text).not.toContain('New Collector');
    expect(text).not.toContain('@');
    const body = JSON.parse(text);
    expect(body.totals.registered).toBeGreaterThan(0);
    expect(body.range).toBe('all');
  });

  it('refuses an unknown range', async () => {
    signInAs(await makeUser('ADMIN'));
    expect((await analytics(request('/api/admin/analytics?range=1y'))).status).toBe(400);
  });
});
