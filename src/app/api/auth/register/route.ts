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
 * }
 *
 * RESPONSES:
 * - 201: User created successfully
 * - 400: Validation failed (invalid input)
 * - 409: Email already exists
 * - 500: Internal server error
 */

import { NextRequest, NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { registerSchema } from '@/lib/validations';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';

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
    const body = await req.json();

    // ----------------------------------------
    // STEP 2: Validate Input Data
    // Uses Zod schema to ensure all required fields are present
    // and conform to expected formats (valid email, password strength, etc.)
    // ----------------------------------------
    const validated = registerSchema.safeParse(body);

    if (!validated.success) {
      // Validation failed - return detailed error messages
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    // Extract validated data
    const { name, email, password } = validated.data;

    // ----------------------------------------
    // STEP 3: Check for Existing User
    // Emails must be unique in the system
    // ----------------------------------------
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      // User with this email already exists - return conflict error
      return NextResponse.json(
        { error: 'User with this email already exists' },
        { status: 409 }
      );
    }

    // ----------------------------------------
    // STEP 4: Hash Password
    // Uses bcrypt with 12 rounds for security
    // NEVER store plain-text passwords!
    // ----------------------------------------
    const hashedPassword = await hash(password, 12);

    // ----------------------------------------
    // STEP 5: Create User in Database
    // New users start with 'USER' role by default
    // Password is stored as hashed value
    // ----------------------------------------
    const user = await prisma.user.create({
      data: {
        name,
        email,
        hashedPassword, // Hashed password, not plain text
        role: 'USER',   // Default role for new registrations
      },
      // Only select safe fields to return (exclude password hash)
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });

    // ----------------------------------------
    // STEP 6: Return Success Response
    // ----------------------------------------
    return NextResponse.json(
      { message: 'User created successfully', user },
      { status: 201 }
    );
  } catch (error) {
    // Log the error type and message only; the client gets a generic reply
    logError('[REGISTER] Registration error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
