import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createCharacterSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';

// GET /api/lookup/characters - List all characters
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search');

    const characters = await prisma.character.findMany({
      where: search
        ? { name: { contains: search, mode: 'insensitive' } }
        : undefined,
      orderBy: { name: 'asc' },
      include: {
        _count: {
          // Only pins this viewer can see in the catalog
          select: { pins: { where: { pin: visiblePinsWhere(session.user) } } },
        },
      },
    });

    return NextResponse.json(characters);
  } catch (error) {
    logError('Error fetching characters', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/lookup/characters - Create new character
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createCharacterSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    // Check for duplicate
    const existing = await prisma.character.findUnique({
      where: { name: validated.data.name },
    });

    if (existing) {
      return NextResponse.json(existing);
    }

    const character = await prisma.character.create({
      data: validated.data,
    });

    return NextResponse.json(character, { status: 201 });
  } catch (error) {
    logError('Error creating character', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
