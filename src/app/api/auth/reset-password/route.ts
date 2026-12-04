/**
 * RESET PASSWORD API ENDPOINT
 * ===========================
 * POST /api/auth/reset-password
 *
 * Completes the password reset process by:
 * 1. Validating the reset token
 * 2. Checking token hasn't expired
 * 3. Updating the user's password
 * 4. Deleting the used token
 *
 * SECURITY FEATURES:
 * - Token must be valid and not expired
 * - Password is hashed with bcrypt (12 rounds)
 * - Token is deleted after successful reset
 * - All tokens for email are deleted (invalidates any unused tokens)
 *
 * REQUEST BODY:
 * {
 *   token: string     - The reset token from the email link
 *   password: string  - The new password (min 8 characters)
 * }
 *
 * RESPONSES:
 * - 200: Password reset successful
 * - 400: Invalid token, expired token, or validation error
 * - 500: Internal server error
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { hashToken } from '@/lib/tokens';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';

// Validation schema for the request
const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Token is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export async function POST(req: NextRequest) {
  try {
    console.log('[RESET PASSWORD] Processing password reset');

    // 10 attempts per hour from one IP
    const limited = await rateLimit('reset-ip', getClientIp(req.headers), 10, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    // ----------------------------------------
    // STEP 1: Parse and validate request body
    // ----------------------------------------
    const body = await req.json();
    const validated = resetPasswordSchema.safeParse(body);

    if (!validated.success) {
      console.log('[RESET PASSWORD] Validation failed:', validated.error.issues);
      return NextResponse.json(
        { error: 'Invalid request', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { token, password } = validated.data;

    // ----------------------------------------
    // STEP 2: Find the reset token in database
    // ----------------------------------------
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token: hashToken(token) },
    });

    if (!resetToken) {
      console.log('[RESET PASSWORD] Token not found');
      return NextResponse.json(
        { error: 'Invalid or expired reset link. Please request a new one.' },
        { status: 400 }
      );
    }

    // ----------------------------------------
    // STEP 3: Check if token has expired
    // ----------------------------------------
    if (new Date() > resetToken.expiresAt) {
      console.log('[RESET PASSWORD] Token has expired');

      // Delete the expired token
      await prisma.passwordResetToken.delete({
        where: { id: resetToken.id },
      });

      return NextResponse.json(
        { error: 'Reset link has expired. Please request a new one.' },
        { status: 400 }
      );
    }

    // ----------------------------------------
    // STEP 4: Find the user by email
    // ----------------------------------------
    const user = await prisma.user.findUnique({
      where: { email: resetToken.email },
    });

    if (!user) {
      console.log('[RESET PASSWORD] User not found for token');

      // Delete the token since user doesn't exist
      await prisma.passwordResetToken.delete({
        where: { id: resetToken.id },
      });

      return NextResponse.json(
        { error: 'User not found. Please contact support.' },
        { status: 400 }
      );
    }

    // ----------------------------------------
    // STEP 5: Hash the new password
    // ----------------------------------------
    console.log('[RESET PASSWORD] Hashing new password');
    const hashedPassword = await hash(password, 12);

    // ----------------------------------------
    // STEP 6: Update user's password
    // ----------------------------------------
    await prisma.user.update({
      where: { id: user.id },
      // passwordChangedAt signs out every session issued before this moment
      data: { hashedPassword, passwordChangedAt: new Date() },
    });
    console.log('[RESET PASSWORD] Password updated for user:', user.id);

    // ----------------------------------------
    // STEP 7: Delete all reset tokens for this email
    // This invalidates any other unused tokens
    // ----------------------------------------
    await prisma.passwordResetToken.deleteMany({
      where: { email: resetToken.email },
    });
    console.log('[RESET PASSWORD] Cleared all reset tokens for email');

    // ----------------------------------------
    // STEP 8: Return success response
    // ----------------------------------------
    return NextResponse.json({
      message: 'Password reset successfully. You can now sign in with your new password.',
    });
  } catch (error) {
    console.error('[RESET PASSWORD] Error:', error);
    return NextResponse.json(
      { error: 'An error occurred. Please try again later.' },
      { status: 500 }
    );
  }
}
