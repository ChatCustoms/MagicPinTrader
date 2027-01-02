// Email is never sent from a Vercel Preview deployment, even with a key set
// there by mistake; Production and the missing-key case behave as before.
// The Resend SDK is replaced by a recorder, so nothing is ever sent: with no
// key it runs the real SDK's constructor check, which throws before any request.
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { resendCreated, emailsSend } = vi.hoisted(() => ({
  resendCreated: vi.fn(),
  emailsSend: vi.fn<(message: { to: string; subject: string; html: string }) => Promise<{ data: { id: string } | null; error: unknown }>>(
    async () => ({ data: { id: 'email-1' }, error: null })
  ),
}));
vi.mock('resend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('resend')>();
  class Resend {
    emails = { send: emailsSend };
    constructor(key?: string) {
      resendCreated();
      if (!key) new actual.Resend(key); // the real "Missing API key" check
    }
  }
  return { Resend };
});

// Work the routes hand to after() runs only when the test asks for it
const afterQueue: (() => unknown)[] = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn((task: () => unknown) => void afterQueue.push(task)),
}));
async function runAfter() {
  while (afterQueue.length) await afterQueue.shift()!();
}

// Always allowed, and recorded, so tests can see which limits were used
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  rateLimit: vi.fn(async () => ({ ok: true, retryAfterSeconds: 0 })),
}));

import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rate-limit';
import {
  emailEnabled,
  isPreviewDeployment,
  sendAlreadyRegisteredEmail,
  sendPasswordResetEmail,
  sendTradeEmail,
  sendVerificationEmail,
} from '@/lib/email';
import { alertNewOffer } from '@/lib/trade-alerts';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as forgotPassword } from '@/app/api/auth/forgot-password/route';
import { makeUser, request } from './helpers';

const KEY = 're_test_not_a_real_key';
const NOTICE = 'Email is disabled in Vercel Preview deployments; nothing was sent';
const saved = { VERCEL_ENV: process.env.VERCEL_ENV, RESEND_API_KEY: process.env.RESEND_API_KEY };

function setEnv(vercelEnv: string | undefined, key: string | undefined) {
  for (const [name, value] of [['VERCEL_ENV', vercelEnv], ['RESEND_API_KEY', key]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  afterQueue.length = 0;
  resendCreated.mockClear();
  emailsSend.mockClear();
  vi.mocked(rateLimit).mockClear();
  info = vi.spyOn(console, 'info').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  setEnv(saved.VERCEL_ENV, saved.RESEND_API_KEY);
  info.mockRestore();
  error.mockRestore();
});

const logged = () => JSON.stringify([...info.mock.calls, ...error.mock.calls]);
const allSenders = (to: string) => [
  () => sendVerificationEmail(to, 'token-1'),
  () => sendAlreadyRegisteredEmail(to),
  () => sendPasswordResetEmail(to, 'token-2'),
  () => sendTradeEmail(to, 'Subject', 'Heading', ['Body'], { label: 'Open', url: 'https://example.test/x' }),
];

describe('the switch', () => {
  it('is off in Preview even with a key, on in Production or locally with a key, off with no key', () => {
    const cases: [string | undefined, string | undefined, boolean][] = [
      ['preview', KEY, false],
      ['preview', undefined, false],
      ['production', KEY, true],
      [undefined, KEY, true], // local and test runs
      ['development', KEY, true],
      ['production', undefined, false],
      ['production', '', false],
      [undefined, undefined, false],
    ];
    for (const [vercelEnv, key, enabled] of cases) {
      setEnv(vercelEnv, key);
      expect(emailEnabled(), `${vercelEnv}/${key ? 'key' : 'no key'}`).toBe(enabled);
      expect(isPreviewDeployment()).toBe(vercelEnv === 'preview');
    }
  });
});

describe('Preview with a key', () => {
  it('sends nothing and never creates a Resend client, for every kind of email', async () => {
    setEnv('preview', KEY);
    const to = 'preview-person@example.test';
    for (const sendOne of allSenders(to)) await expect(sendOne()).resolves.toBeNull();
    expect(resendCreated).not.toHaveBeenCalled();
    expect(emailsSend).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(4);
    expect(info).toHaveBeenCalledWith(NOTICE);
    // No recipient, key or link in the logs
    expect(logged()).not.toContain(to);
    expect(logged()).not.toContain(KEY);
    expect(logged()).not.toContain('token-');
    expect(error).not.toHaveBeenCalled();
  });
});

describe('Production with a key', () => {
  it('sends every kind of email through Resend as before', async () => {
    setEnv('production', KEY);
    const to = 'prod-person@example.test';
    for (const sendOne of allSenders(to)) await expect(sendOne()).resolves.toEqual({ id: 'email-1' });
    expect(resendCreated).toHaveBeenCalledTimes(4);
    expect(emailsSend).toHaveBeenCalledTimes(4);
    const reset = emailsSend.mock.calls.find(([m]) => m.subject === 'Reset Your Password - MagicPinTrader')?.[0];
    expect(reset).toMatchObject({ to });
    expect(reset?.html).toContain('/auth/reset-password?token=token-2');
    expect(info).not.toHaveBeenCalled();
  });

  it('still passes a provider error back to the caller', async () => {
    setEnv('production', KEY);
    emailsSend.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'bad sender' } });
    await expect(sendPasswordResetEmail('prod-person@example.test', 't')).rejects.toMatchObject({ message: 'bad sender' });
  });
});

describe('no key (outside Preview)', () => {
  it('fails as before: Resend refuses to start, before anything is sent', async () => {
    for (const vercelEnv of ['production', undefined]) {
      setEnv(vercelEnv, undefined);
      await expect(sendVerificationEmail('x@example.test', 't')).rejects.toThrow(/Missing API key/);
      await expect(sendPasswordResetEmail('x@example.test', 't')).rejects.toThrow(/Missing API key/);
    }
    expect(emailsSend).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });
});

describe('no way around the guard', () => {
  it('only src/lib/email.ts uses the Resend SDK', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) files.push(full);
      }
    };
    const src = path.join(__dirname, '..', 'src');
    walk(src);
    const users = files
      .filter((f) => /from ['"]resend['"]|require\(['"]resend['"]\)|new Resend\(/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(src, f));
    expect(users).toEqual([path.join('lib', 'email.ts')]);
  });
});

describe('sign-up, password reset and trade alerts in Preview', () => {
  it('sign-up: succeeds, leaves the account unconfirmed with a link saved, and emails nothing', async () => {
    setEnv('preview', KEY);
    const email = `preview-signup-${Date.now()}@example.test`;
    const res = await register(request('/api/auth/register', { method: 'POST', body: { name: 'Preview Tester', email, password: 'password123' } }));
    await runAfter();
    expect(res.status).toBe(200);
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerifiedAt: true } });
    expect(user?.emailVerifiedAt).toBeNull();
    expect(await prisma.emailVerificationToken.count({ where: { userId: user!.id } })).toBe(1);
    expect(resendCreated).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(NOTICE);
    expect(error).not.toHaveBeenCalled(); // not reported as a failure
    expect(logged()).not.toContain(email);
  });

  it('sign-up with no key (outside Preview): same result, and the failure is logged as before', async () => {
    setEnv('production', undefined);
    const email = `nokey-signup-${Date.now()}@example.test`;
    const res = await register(request('/api/auth/register', { method: 'POST', body: { name: 'No Key', email, password: 'password123' } }));
    await runAfter();
    expect(res.status).toBe(200);
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerifiedAt: true } });
    expect(user?.emailVerifiedAt).toBeNull();
    expect(emailsSend).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^Failed to send verification email: Error: Missing API key/));
    expect(logged()).not.toContain(email);
  });

  it('password reset: same generic answer, a reset link saved, and nothing sent', async () => {
    setEnv('preview', KEY);
    const user = await makeUser();
    const res = await forgotPassword(request('/api/auth/forgot-password', { method: 'POST', body: { email: user.email } }));
    await runAfter();
    expect(res.status).toBe(200);
    expect((await res.json()).message).toMatch(/If an account with that email exists/);
    expect(await prisma.passwordResetToken.count({ where: { email: user.email } })).toBe(1);
    expect(resendCreated).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(NOTICE);
    expect(error).not.toHaveBeenCalled();
  });

  async function offerBetweenTwoUsers() {
    const [from, to] = [await makeUser(), await makeUser()];
    const offer = await prisma.tradeOffer.create({ data: { fromUserId: from.id, toUserId: to.id } });
    return { offer, to };
  }
  const alertLimitUsed = () => vi.mocked(rateLimit).mock.calls.some(([bucket]) => bucket === 'alert-to' || bucket === 'alert-all');

  it('trade alert: skipped before any daily limit is used, in Preview with a key', async () => {
    setEnv('preview', KEY);
    const { offer } = await offerBetweenTwoUsers();
    await alertNewOffer(offer.id);
    expect(resendCreated).not.toHaveBeenCalled();
    expect(alertLimitUsed()).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });

  it('trade alert: skipped the same way with no key', async () => {
    setEnv('production', undefined);
    const { offer } = await offerBetweenTwoUsers();
    await alertNewOffer(offer.id);
    expect(resendCreated).not.toHaveBeenCalled();
    expect(alertLimitUsed()).toBe(false);
  });

  it('trade alert: sent in Production with a key, as before', async () => {
    setEnv('production', KEY);
    const { offer, to } = await offerBetweenTwoUsers();
    await alertNewOffer(offer.id);
    expect(alertLimitUsed()).toBe(true);
    expect(emailsSend).toHaveBeenCalledTimes(1);
    expect(emailsSend.mock.calls[0][0]).toMatchObject({ to: to.email });
  });
});
