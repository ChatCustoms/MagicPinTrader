import { createHmac } from 'crypto';
import { isIP } from 'net';
import { NextResponse } from 'next/server';
import { prisma } from './prisma';

export type RateLimitResult = { ok: boolean; retryAfterSeconds: number };

// Counters live in Postgres (the RateLimit table) because Vercel runs many
// short-lived instances: an in-memory counter would reset constantly.
//
// Fixed window: every request in the current window increments one row.
// `bucket` names the limit (e.g. 'signin-ip'); `id` is what is being limited
// (an IP, an email, a user id). The id is HMAC-hashed so the table never
// stores raw emails or IP addresses.
export async function rateLimit(
  bucket: string,
  id: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const expiresAt = new Date(windowStart + windowMs);
  const key = `${bucket}:${hashId(id)}:${windowStart}`;
  const retryAfterSeconds = Math.ceil((expiresAt.getTime() - now) / 1000);

  try {
    // "expiresAt" has no time zone and Prisma reads it as UTC, so store UTC
    // explicitly (otherwise a database not set to UTC would shift it and the
    // cleanup below would delete live counters)
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimit" ("key", "count", "expiresAt")
      VALUES (${key}, 1, (${expiresAt}::timestamptz AT TIME ZONE 'UTC'))
      ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimit"."count" + 1
      RETURNING "count"`;

    // Occasionally clear out expired windows so the table stays small.
    if (Math.random() < 0.02) {
      await prisma.rateLimit.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
    }

    const count = Number(rows[0]?.count ?? 0);
    return { ok: count <= limit, retryAfterSeconds };
  } catch (error) {
    // Fail open: a fault in the limiter must not lock every user out.
    console.error('[RATE LIMIT] check failed:', error instanceof Error ? error.message : 'unknown error');
    return { ok: true, retryAfterSeconds: 0 };
  }
}

// The client's IP address, for per-IP rate limits.
//
// Production runs only on Vercel. Vercel's edge sets X-Forwarded-For to the
// address of the client that connected and does not pass on a value sent
// with the request: "we currently overwrite the X-Forwarded-For header and
// do not forward external IPs. This restriction is in place to prevent IP
// spoofing" (https://vercel.com/docs/headers/request-headers). So:
//   - The header is trusted only when the app runs on Vercel (VERCEL=1, a
//     system environment variable Vercel sets at build and runtime), and
//     only if it holds exactly one valid IP address. A list, or anything
//     that isn't an IP, means it didn't come from Vercel as documented.
//   - x-real-ip and every other forwarding header are ignored.
//   - Anywhere else (local development, tests, the suspended Render
//     service if it were ever resumed) forwarding headers are whatever the
//     client sent, so they are ignored too.
// When no trusted address is available, every such request shares one
// bucket ('unknown'): the limit still applies, and nobody can pick their
// own address to get a fresh one. Limits on emails and user ids don't use
// this and are unaffected.
export const UNKNOWN_CLIENT = 'unknown';

let warnedNotOnVercel = false;

export function getClientIp(headers: Headers): string {
  if (process.env.VERCEL !== '1') {
    // Expected locally; in a production deployment it would mean per-IP
    // limits are shared by everyone, so say so once in the logs
    if (process.env.NODE_ENV === 'production' && !warnedNotOnVercel) {
      warnedNotOnVercel = true;
      console.warn('[RATE LIMIT] Not running on Vercel: per-IP limits use one shared bucket');
    }
    return UNKNOWN_CLIENT;
  }
  const forwarded = headers.get('x-forwarded-for')?.trim();
  if (!forwarded || forwarded.includes(',')) return UNKNOWN_CLIENT;
  return isIP(forwarded) ? forwarded : UNKNOWN_CLIENT;
}

export function tooManyRequests(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: 'Too many attempts. Please wait a few minutes and try again.' },
    { status: 429, headers: { 'Retry-After': String(Math.max(retryAfterSeconds, 1)) } }
  );
}

function hashId(id: string): string {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? 'rate-limit';
  return createHmac('sha256', secret)
    .update(id.toLowerCase())
    .digest('hex')
    .slice(0, 32);
}
