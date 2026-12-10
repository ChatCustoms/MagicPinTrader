/**
 * POST /api/auth/resend-verification  { email }
 * Sends a new sign-up link if the address has an unconfirmed account.
 * Always gives the same answer, so it reveals nothing about accounts.
 */
import { NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { sendNewVerificationLink } from '@/lib/email-verification';
import { logError } from '@/lib/log';

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email().max(320) });
const ANSWER = { message: 'If that account still needs confirming, a new link is on its way.' };

export async function POST(req: NextRequest) {
  try {
    const limited = await rateLimit('resend-ip', getClientIp(req.headers), 10, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
    }
    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (user && !user.emailVerifiedAt) {
      after(() => sendNewVerificationLink(user.id, user.email));
    }
    return NextResponse.json(ANSWER);
  } catch (error) {
    logError('Error resending verification', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
