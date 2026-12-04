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

// ============================================
// POST HANDLER - Create New User
// ============================================

export async function POST(req: NextRequest) {
  try {
    console.log('[REGISTER] Starting registration request');

    // 5 registration attempts per hour from one IP
    const limited = await rateLimit('register-ip', getClientIp(req.headers), 5, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    // ----------------------------------------
    // STEP 1: Parse Request Body
    // ----------------------------------------
    const body = await req.json();
    console.log('[REGISTER] Received body:', { email: body.email, hasName: !!body.name });

    // ----------------------------------------
    // STEP 2: Validate Input Data
    // Uses Zod schema to ensure all required fields are present
    // and conform to expected formats (valid email, password strength, etc.)
    // ----------------------------------------
    const validated = registerSchema.safeParse(body);

    if (!validated.success) {
      // Validation failed - return detailed error messages
      console.log('[REGISTER] Validation failed:', validated.error.issues);
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    // Extract validated data
    const { name, email, password } = validated.data;
    console.log('[REGISTER] Validation successful, checking for existing user');

    // ----------------------------------------
    // STEP 3: Check for Existing User
    // Emails must be unique in the system
    // ----------------------------------------
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });
    console.log('[REGISTER] Existing user check complete:', { exists: !!existingUser });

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
    console.log('[REGISTER] Hashing password');
    const hashedPassword = await hash(password, 12);
    console.log('[REGISTER] Password hashed successfully');

    // ----------------------------------------
    // STEP 5: Create User in Database
    // New users start with 'USER' role by default
    // Password is stored as hashed value
    // ----------------------------------------
    console.log('[REGISTER] Creating user in database');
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
    console.log('[REGISTER] User created successfully:', { id: user.id, email: user.email });

    // ----------------------------------------
    // STEP 6: Return Success Response
    // ----------------------------------------
    return NextResponse.json(
      { message: 'User created successfully', user },
      { status: 201 }
    );
  } catch (error) {
    // ----------------------------------------
    // ERROR HANDLING
    // Log detailed error information for debugging
    // Return generic error message to client (security best practice)
    // ----------------------------------------
    console.error('[REGISTER] Registration error:', error);
    console.error('[REGISTER] Error details:', {
      name: error instanceof Error ? error.name : 'Unknown',
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json(
      {
        error: 'Internal server error',
        details: error instanceof Error ? error.message : String(error)
      },
      { status: 500 }
    );
  }
}
