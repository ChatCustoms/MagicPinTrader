// Sign-in timing (F9), session lifetime and "Sign out everywhere" (F12).
// Uses the real auth.ts callbacks; only auth() (who is signed in for a
// route) is mocked, as in the other tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashSync } from 'bcryptjs';

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  auth: vi.fn(),
}));
vi.mock('bcryptjs', async (importOriginal) => {
  const real = await importOriginal<typeof import('bcryptjs')>();
  return { ...real, compare: vi.fn(real.compare) };
});
// Work scheduled with after() is collected here and run by the test
const scheduled: (() => Promise<void>)[] = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => { scheduled.push(fn); },
}));
vi.mock('@/lib/email', () => ({ sendPasswordResetEmail: vi.fn() }));

import { compare } from 'bcryptjs';
import { NextRequest } from 'next/server';
import { SESSION_MAX_SECONDS, authConfig, authorizeCredentials } from '@/lib/auth';
import { POST as forgotPassword } from '@/app/api/auth/forgot-password/route';
import { POST as signOutEverywhere } from '@/app/api/profile/sign-out-everywhere/route';
import { sendPasswordResetEmail } from '@/lib/email';
import { prisma } from '@/lib/prisma';
import { makeUser, signInAs } from './helpers';

afterEach(() => {
  vi.mocked(compare).mockClear();
  scheduled.length = 0;
});

const now = () => Math.floor(Date.now() / 1000);
const DAY = 24 * 60 * 60;
const signInRequest = new Request('http://localhost/api/auth/callback/credentials', { method: 'POST' });

// The jwt callback as NextAuth calls it on a session read (no `user`)
type Token = { id: string; signedInAt?: number; role?: string };
const readSession = (token: Token) =>
  (authConfig.callbacks!.jwt as unknown as (a: { token: Token }) => Promise<Token | null>)({ token: { ...token } });

async function userWithPassword(password: string, verified = true) {
  const user = await makeUser();
  return prisma.user.update({
    where: { id: user.id },
    // cost 4 keeps the test quick; compare reads the cost from the hash
    data: { hashedPassword: hashSync(password, 4), emailVerifiedAt: verified ? new Date() : null },
  });
}

describe('signing in (F9)', () => {
  it('checks a password even for an unknown email, against a cost-12 hash', async () => {
    const result = await authorizeCredentials({ email: `nobody-${now()}@example.test`, password: 'whatever1' }, signInRequest);
    expect(result).toBeNull();
    expect(compare).toHaveBeenCalledTimes(1);
    const [, hashUsed] = vi.mocked(compare).mock.calls[0];
    expect(hashUsed).toMatch(/^\$2[aby]\$12\$/);
  });

  it('refuses a wrong password and accepts the right one', async () => {
    const user = await userWithPassword('right password');
    expect(await authorizeCredentials({ email: user.email, password: 'wrong password' }, signInRequest)).toBeNull();
    expect(await authorizeCredentials({ email: user.email, password: 'right password' }, signInRequest)).toMatchObject({ id: user.id });
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it('still says "unverified" only after the right password', async () => {
    const user = await userWithPassword('right password', false);
    expect(await authorizeCredentials({ email: user.email, password: 'wrong password' }, signInRequest)).toBeNull();
    await expect(authorizeCredentials({ email: user.email, password: 'right password' }, signInRequest)).rejects.toMatchObject({
      code: 'email_unverified',
    });
  });
});

describe('session lifetime (F12)', async () => {
  const user = await makeUser();

  it('ends a session after 14 days without a visit', () => {
    expect(authConfig.session?.maxAge).toBe(14 * DAY);
  });

  it('ends any session 30 days after sign-in, even one in daily use', async () => {
    expect(SESSION_MAX_SECONDS).toBe(30 * DAY);
    expect(await readSession({ id: user.id, signedInAt: now() - 29 * DAY })).toMatchObject({ id: user.id });
    expect(await readSession({ id: user.id, signedInAt: now() - 31 * DAY })).toBeNull();
    expect(await readSession({ id: user.id })).toBeNull(); // no sign-in time at all
  });

  it('keeps a fresh session and refreshes the role from the database', async () => {
    expect(await readSession({ id: user.id, signedInAt: now(), role: 'ADMIN' })).toMatchObject({ role: 'USER' });
  });
});

describe('sign out everywhere (F12)', async () => {
  it('refuses a signed-out request', async () => {
    signInAs(null);
    expect((await signOutEverywhere()).status).toBe(401);
  });

  it('ends every session that began before it, and none that begin after', async () => {
    const user = await makeUser();
    const other = await makeUser();
    const before = { id: user.id, signedInAt: now() - 60 };
    expect(await readSession(before)).not.toBeNull();

    signInAs(user);
    expect((await signOutEverywhere()).status).toBe(200);

    expect(await readSession(before)).toBeNull();
    expect(await readSession({ id: user.id, signedInAt: now() + 1 })).not.toBeNull(); // signed in again
    // Nobody else is affected
    expect(await readSession({ id: other.id, signedInAt: now() - 60 })).not.toBeNull();
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(fresh.hashedPassword).toBe(user.hashedPassword); // password unchanged
  });
});

describe('forgot password (F9)', () => {
  const forgot = (email: string) =>
    forgotPassword(new NextRequest('http://localhost/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
      headers: { 'content-type': 'application/json' },
    }));

  it('answers a known and an unknown address the same, before doing the work', async () => {
    const user = await makeUser();
    const known = await forgot(user.email);
    expect(await prisma.passwordResetToken.count({ where: { email: user.email } })).toBe(0); // not yet
    expect(scheduled).toHaveLength(1);

    const unknown = await forgot(`nobody-${now()}@example.test`);
    expect(scheduled).toHaveLength(1); // nothing to do for an unknown address
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());

    // After the response: the token is stored (hashed) and the email sent
    await scheduled[0]();
    expect(await prisma.passwordResetToken.count({ where: { email: user.email } })).toBe(1);
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(user.email, expect.stringMatching(/^[0-9a-f]{64}$/));
    const stored = await prisma.passwordResetToken.findFirstOrThrow({ where: { email: user.email } });
    expect(stored.token).not.toBe(vi.mocked(sendPasswordResetEmail).mock.calls[0][1]);
  });

  it('answers malformed JSON with a 400', async () => {
    const res = await forgotPassword(new NextRequest('http://localhost/api/auth/forgot-password', {
      method: 'POST',
      body: '{"email":',
      headers: { 'content-type': 'application/json' },
    }));
    expect(res.status).toBe(400);
  });
});
