import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createSetSchema } from '@/lib/validations';
import { logError } from '@/lib/log';

// GET /api/lookup/sets
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search');

    const sets = await prisma.set.findMany({
      where: search
        ? { name: { contains: search, mode: 'insensitive' } }
        : undefined,
      orderBy: [{ year: 'desc' }, { name: 'asc' }],
      include: {
        _count: {
          select: { pins: true },
        },
      },
    });

    return NextResponse.json(sets);
  } catch (error) {
    logError('Error fetching sets', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/lookup/sets
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createSetSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const existing = await prisma.set.findUnique({
      where: { name: validated.data.name },
    });

    if (existing) {
      return NextResponse.json(existing);
    }

    const set = await prisma.set.create({
      data: validated.data,
    });

    return NextResponse.json(set, { status: 201 });
  } catch (error) {
    logError('Error creating set', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
