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

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendPasswordResetEmail } from '@/lib/email';
import { randomBytes } from 'crypto';
import { hashToken } from '@/lib/tokens';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { z } from 'zod';

// Validation schema for the request
const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address'),
});

export async function POST(req: NextRequest) {
  try {
    console.log('[FORGOT PASSWORD] Processing reset request');

    // 10 requests per hour from one IP
    const byIp = await rateLimit('forgot-ip', getClientIp(req.headers), 10, 60 * 60);
    if (!byIp.ok) {
      return tooManyRequests(byIp.retryAfterSeconds);
    }

    // ----------------------------------------
    // STEP 1: Parse and validate request body
    // ----------------------------------------
    const body = await req.json();
    const validated = forgotPasswordSchema.safeParse(body);

    if (!validated.success) {
      console.log('[FORGOT PASSWORD] Validation failed:', validated.error.issues);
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
      console.log('[FORGOT PASSWORD] User not found, returning success anyway');
      return NextResponse.json({
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    }

    // ----------------------------------------
    // STEP 3: Delete any existing tokens for this email
    // ----------------------------------------
    await prisma.passwordResetToken.deleteMany({
      where: { email: normalizedEmail },
    });
    console.log('[FORGOT PASSWORD] Cleared existing tokens');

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
    console.log('[FORGOT PASSWORD] Token created, expires at:', expiresAt);

    // ----------------------------------------
    // STEP 6: Send password reset email
    // ----------------------------------------
    try {
      await sendPasswordResetEmail(normalizedEmail, token);
      console.log('[FORGOT PASSWORD] Reset email sent successfully');
    } catch (emailError) {
      console.error('[FORGOT PASSWORD] Failed to send email:', emailError);
      // Don't expose email sending failures to the user
      // The token is still created, so admin can manually help if needed
    }

    // ----------------------------------------
    // STEP 7: Return success response
    // Always return success to prevent email enumeration
    // ----------------------------------------
    return NextResponse.json({
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  } catch (error) {
    console.error('[FORGOT PASSWORD] Error:', error);
    // Include error details in development/debugging
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('[FORGOT PASSWORD] Error message:', errorMessage);
    return NextResponse.json(
      {
        error: 'An error occurred. Please try again later.',
        // Remove this debug line in production after fixing
        debug: process.env.NODE_ENV === 'development' ? errorMessage : undefined
      },
      { status: 500 }
    );
  }
}
