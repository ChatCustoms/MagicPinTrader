/**
 * POST /api/auth/verify-email  { token }
 * Confirms the email address behind a sign-up link.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { confirmEmail } from '@/lib/email-verification';
import { logError } from '@/lib/log';

const bodySchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) });

export async function POST(req: NextRequest) {
  try {
    const limited = await rateLimit('verify-ip', getClientIp(req.headers), 20, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success || !(await confirmEmail(parsed.data.token))) {
      return NextResponse.json(
        { error: 'This link is invalid or has expired. Sign in to get a new one.' },
        { status: 400 }
      );
    }
    return NextResponse.json({ message: 'Email confirmed' });
  } catch (error) {
    logError('Error confirming email', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
