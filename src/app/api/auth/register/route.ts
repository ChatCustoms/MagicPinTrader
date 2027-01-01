/**
 * USER REGISTRATION API ENDPOINT
 * ===============================
 * POST /api/auth/register
 *
 * This endpoint handles new user account creation. It validates the input,
 * checks for existing users, hashes the password, and creates a new user
 * in the database.
 *
 * SECURITY FEATURES:
 * - Password hashing with bcrypt (12 rounds)
 * - Email uniqueness validation
 * - Input validation with Zod schema
 * - Sensitive data excluded from response
 *
 * REQUEST BODY:
 * {
 *   name: string      - User's display name
 *   email: string     - User's email address (must be unique)
 *   password: string  - User's password (will be hashed)
 *   attribution?: object - where the sign-up came from: UTM tags, referring
 *                          host, optional "how did you hear" answer
 *                          (cleaned field by field: src/lib/attribution.ts)
 * }
 *
 * RESPONSES:
 * - 200: "Check your email" (always, whether or not the email is registered)
 * - 400: Validation failed (invalid input)
 * - 429: Too many sign-ups from this network
 * - 500: Internal server error
 *
 * New accounts can't sign in until the emailed link is clicked
 * (src/lib/email-verification.ts).
 */

import { NextRequest, NextResponse, after } from 'next/server';
import { hash } from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { registerSchema } from '@/lib/validations';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';
import { sendAlreadyRegistered, sendNewVerificationLink } from '@/lib/email-verification';
import { NO_ATTRIBUTION, parseAttribution } from '@/lib/attribution';
import { recordAttribution } from '@/lib/acquisition-analytics';

// ============================================
// POST HANDLER - Create New User
// ============================================

export async function POST(req: NextRequest) {
  try {

    // 5 registration attempts per hour from one IP
    const limited = await rateLimit('register-ip', getClientIp(req.headers), 5, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    // ----------------------------------------
    // STEP 1: Parse Request Body
    // ----------------------------------------
    const body = await req.json().catch(() => null);

    // ----------------------------------------
    // STEP 2: Validate Input Data
    // Uses Zod schema to ensure all required fields are present
    // and conform to expected formats (valid email, password strength, etc.)
    // ----------------------------------------
    const validated = registerSchema.safeParse(body);

    if (!validated.success) {
      // Validation failed - return detailed error messages
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    // Extract validated data
    const { name, email, password } = validated.data;

    // ----------------------------------------
    // STEP 3: Create or refresh the account, then email the address
    // The reply is the same whether or not the email is registered, and the
    // emails go out after the reply, so neither the answer nor its timing
    // reveals who has an account.
    // ----------------------------------------
    const hashedPassword = await hash(password, 12); // always, for even timing
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerifiedAt: true },
    });

    if (existing?.emailVerifiedAt) {
      // A confirmed account: change nothing, tell its owner
      after(() => sendAlreadyRegistered(email));
    } else {
      // New, or registered but never confirmed (which proves nothing, so the
      // newest sign-up wins: nobody can hold an address they don't own)
      const user = existing
        ? await prisma.user.update({
            where: { id: existing.id },
            data: { name, hashedPassword, passwordChangedAt: new Date() },
            select: { id: true },
          })
        : await prisma.user.create({
            data: { name, email, hashedPassword, role: 'USER' },
            select: { id: true },
          });
      after(() => sendNewVerificationLink(user.id, email));
      // Where the account came from: saved after the reply (like the email,
      // so it can't change the timing) and only if none is saved yet. Every
      // new sign-up gets a record, empty if nothing usable was sent, which
      // tells "no tag or referrer" apart from accounts older than tracking.
      // It never fails the sign-up.
      const attribution = parseAttribution(body?.attribution) ?? NO_ATTRIBUTION;
      after(() => recordAttribution(user.id, attribution));
    }

    return NextResponse.json(
      { message: 'Check your email to finish signing up.' },
      { status: 200 }
    );
  } catch (error) {
    // Log the error type and message only; the client gets a generic reply
    logError('[REGISTER] Registration error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
