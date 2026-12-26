import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createLabel } from '@/lib/lookup-create';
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

// POST /api/lookup/characters - staff only (see src/lib/lookup-create.ts)
export async function POST(req: NextRequest) {
  return createLabel(req, 'character');
}
