// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Without
// CRON_SECRET set, every request is refused, so a cron route is never open
// to the public. (The same check as src/app/api/cron/daily/route.ts, which
// is left as it is.)

import { createHash, timingSafeEqual } from 'crypto';

export function isCronRequest(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  // Compare hashes so the lengths always match for timingSafeEqual
  const a = createHash('sha256').update(header).digest();
  const b = createHash('sha256').update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}
