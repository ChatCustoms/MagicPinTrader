// GET /api/cron/daily - run once a day by Vercel Cron (see vercel.json).
//
// Three jobs:
//   - keeps the Supabase free project awake: it pauses after 7 days without
//     database activity, so this reads and writes the database every day
//   - housekeeping: removes expired rate-limit counters and expired
//     password-reset / email-confirmation links (an expired link already
//     gets the same "request a new one" answer as an unknown one)
//   - the opt-in daily "new trade matches" email (src/lib/trade-alerts.ts)
//
// Vercel sends "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET
// set, the route refuses every request, so it is never open to the public.

import { NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { sendMatchDigests } from '@/lib/trade-alerts';

export const dynamic = 'force-dynamic';

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  // Compare hashes so the lengths always match for timingSafeEqual
  const a = createHash('sha256').update(header).digest();
  const b = createHash('sha256').update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  if (!authorized(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now = new Date();
    const [rateLimits, resetLinks, confirmLinks, users] = await prisma.$transaction([
      prisma.rateLimit.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.emailVerificationToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.user.count(),
    ]);
    const matchEmails = await sendMatchDigests();
    return NextResponse.json({
      ok: true,
      users,
      matchEmails,
      removed: { rateLimits: rateLimits.count, resetLinks: resetLinks.count, confirmLinks: confirmLinks.count },
    });
  } catch (error) {
    logError('Daily cron failed', error);
    return NextResponse.json({ error: 'Daily job failed' }, { status: 500 });
  }
}
