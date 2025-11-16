import { NextRequest, NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { registerSchema } from '@/lib/validations';

export async function POST(req: NextRequest) {
  try {
    console.log('[REGISTER] Starting registration request');

    const body = await req.json();
    console.log('[REGISTER] Received body:', { email: body.email, hasName: !!body.name });

    const validated = registerSchema.safeParse(body);

    if (!validated.success) {
      console.log('[REGISTER] Validation failed:', validated.error.issues);
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { name, email, password } = validated.data;
    console.log('[REGISTER] Validation successful, checking for existing user');

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });
    console.log('[REGISTER] Existing user check complete:', { exists: !!existingUser });

    if (existingUser) {
      return NextResponse.json(
        { error: 'User with this email already exists' },
        { status: 409 }
      );
    }

    // Hash password
    console.log('[REGISTER] Hashing password');
    const hashedPassword = await hash(password, 12);
    console.log('[REGISTER] Password hashed successfully');

    // Create user
    console.log('[REGISTER] Creating user in database');
    const user = await prisma.user.create({
      data: {
        name,
        email,
        hashedPassword,
        role: 'USER',
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });
    console.log('[REGISTER] User created successfully:', { id: user.id, email: user.email });

    return NextResponse.json(
      { message: 'User created successfully', user },
      { status: 201 }
    );
  } catch (error) {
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
