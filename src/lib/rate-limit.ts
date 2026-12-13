import { createHmac } from 'crypto';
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

// Vercel sets these headers itself, overwriting anything the client sends.
// Locally there is no proxy, so every request shares the 'unknown' key.
export function getClientIp(headers: Headers): string {
  return (
    headers.get('x-real-ip') ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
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
