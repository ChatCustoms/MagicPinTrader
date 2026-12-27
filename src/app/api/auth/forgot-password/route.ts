/**
 * FORGOT PASSWORD API ENDPOINT
 * ============================
 * POST /api/auth/forgot-password
 *
 * Initiates the password reset process by:
 * 1. Validating the email address
 * 2. Checking if a user exists with that email
 * 3. Creating a secure reset token
 * 4. Sending an email with the reset link
 *
 * SECURITY FEATURES:
 * - Always returns success (prevents email enumeration attacks)
 * - Answers before creating the token or sending the email (both run after
 *   the response), so the response time doesn't reveal whether the account exists
 * - Tokens expire after 1 hour
 * - Old tokens are deleted when new ones are created
 * - Tokens are cryptographically secure
 *
 * REQUEST BODY:
 * { email: string }
 *
 * RESPONSES:
 * - 200: Success (always, even if email doesn't exist)
 * - 400: Invalid email format
 * - 500: Internal server error
 */

import { NextRequest, NextResponse, after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendPasswordResetEmail } from '@/lib/email';
import { randomBytes } from 'crypto';
import { hashToken } from '@/lib/tokens';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { z } from 'zod';
import { logError } from '@/lib/log';

// Validation schema for the request
const forgotPasswordSchema = z.object({
  email: z.string().max(254).email('Invalid email address'),
});

export async function POST(req: NextRequest) {
  try {

    // 10 requests per hour from one IP
    const byIp = await rateLimit('forgot-ip', getClientIp(req.headers), 10, 60 * 60);
    if (!byIp.ok) {
      return tooManyRequests(byIp.retryAfterSeconds);
    }

    // ----------------------------------------
    // STEP 1: Parse and validate request body
    // ----------------------------------------
    const body = await req.json().catch(() => null);
    const validated = forgotPasswordSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Invalid email address' },
        { status: 400 }
      );
    }

    const { email } = validated.data;
    const normalizedEmail = email.toLowerCase().trim();

    // 3 reset emails per hour per address. Past that, answer exactly as if
    // an email was sent, but send nothing: this stops anyone flooding an
    // inbox without revealing whether the account exists.
    const byEmail = await rateLimit('forgot-email', normalizedEmail, 3, 60 * 60);
    if (!byEmail.ok) {
      return NextResponse.json({
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    }

    // ----------------------------------------
    // STEP 2: Check if user exists
    // Note: We don't reveal if the user exists for security
    // ----------------------------------------
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    // If user doesn't exist, still return success to prevent email enumeration
    if (!user) {
      return NextResponse.json({
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    }

    // Steps 3-6 run after the response is sent, so a known address isn't
    // answered more slowly than an unknown one. Failures are only logged.
    after(async () => {
      try {
        // ----------------------------------------
        // STEP 3: Delete any existing tokens for this email
        // ----------------------------------------
        await prisma.passwordResetToken.deleteMany({
          where: { email: normalizedEmail },
        });

        // ----------------------------------------
        // STEP 4: Generate secure reset token
        // 32 bytes = 64 hex characters, cryptographically secure
        // ----------------------------------------
        const token = randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now

        // ----------------------------------------
        // STEP 5: Store token in database
        // ----------------------------------------
        await prisma.passwordResetToken.create({
          data: {
            email: normalizedEmail,
            token: hashToken(token), // store the hash; the raw token is only emailed
            expiresAt,
          },
        });

        // ----------------------------------------
        // STEP 6: Send password reset email
        // ----------------------------------------
        try {
          await sendPasswordResetEmail(normalizedEmail, token);
        } catch (emailError) {
          logError('[FORGOT PASSWORD] Failed to send email', emailError);
          // Don't expose email sending failures to the user
          // The token is still created, so admin can manually help if needed
        }
      } catch (error) {
        logError('[FORGOT PASSWORD] Error after response', error);
      }
    });

    // ----------------------------------------
    // STEP 7: Return success response
    // Always return success to prevent email enumeration
    // ----------------------------------------
    return NextResponse.json({
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  } catch (error) {
    logError('[FORGOT PASSWORD] Error', error);
    return NextResponse.json(
      { error: 'An error occurred. Please try again later.' },
      { status: 500 }
    );
  }
}
