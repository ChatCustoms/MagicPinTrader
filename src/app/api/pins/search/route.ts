import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

// GET /api/pins/search - Search for pins with autocomplete
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q');
    const limit = parseInt(searchParams.get('limit') || '10');

    if (!query || query.length < 2) {
      return NextResponse.json({
        suggestions: [],
        message: 'Query must be at least 2 characters',
      });
    }

    // Search for pins that match the query
    const pins = await prisma.pin.findMany({
      where: {
        status: 'APPROVED', // Only search approved pins
        OR: [
          { title: { contains: query, mode: 'insensitive' } },
          { manufacturer: { contains: query, mode: 'insensitive' } },
          { upcSku: { contains: query, mode: 'insensitive' } },
          { description: { contains: query, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        title: true,
        manufacturer: true,
        releaseYear: true,
        upcSku: true,
        isLimitedEdition: true,
        editionSize: true,
        finish: true,
        colorway: true,
        dimensions: true,
        photos: {
          take: 1,
          select: {
            url: true,
          },
        },
        franchise: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      take: limit,
      orderBy: {
        title: 'asc',
      },
    });

    return NextResponse.json({
      suggestions: pins,
      query,
      count: pins.length,
    });
  } catch (error) {
    logError('Error searching pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
