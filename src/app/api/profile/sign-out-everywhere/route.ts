/**
 * POST /api/profile/sign-out-everywhere
 * Ends every session of the signed-in user, on every device, this one
 * included. It sets passwordChangedAt to now: the session check in auth.ts
 * rejects any session that began before that moment (the same mechanism a
 * password reset uses; the password itself is unchanged).
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';

export async function POST() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = await rateLimit('signout-all-user', session.user.id, 10, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    await prisma.user.update({
      where: { id: session.user.id },
      data: { passwordChangedAt: new Date() },
      select: { id: true },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    logError('Error signing out everywhere', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
