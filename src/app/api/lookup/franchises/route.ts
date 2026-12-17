import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createFranchiseSchema } from '@/lib/validations';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';

// GET /api/lookup/franchises
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search');

    const franchises = await prisma.franchise.findMany({
      where: search
        ? { name: { contains: search, mode: 'insensitive' } }
        : undefined,
      orderBy: { name: 'asc' },
      include: {
        _count: {
          // Only pins this viewer can see in the catalog
          select: { pins: { where: visiblePinsWhere(session.user) } },
        },
      },
    });

    return NextResponse.json(franchises);
  } catch (error) {
    logError('Error fetching franchises', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/lookup/franchises
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createFranchiseSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const existing = await prisma.franchise.findUnique({
      where: { name: validated.data.name },
    });

    if (existing) {
      return NextResponse.json(existing);
    }

    const franchise = await prisma.franchise.create({
      data: validated.data,
    });

    return NextResponse.json(franchise, { status: 201 });
  } catch (error) {
    logError('Error creating franchise', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
