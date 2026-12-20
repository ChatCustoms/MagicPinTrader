import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

// GET /api/pins/public - Get all approved pins (public access)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '12');
    const search = searchParams.get('search') || '';
    const franchiseId = searchParams.get('franchiseId') || '';
    const setId = searchParams.get('setId') || '';
    const isLimitedEdition = searchParams.get('isLimitedEdition');

    const skip = (page - 1) * limit;

    // Build where clause
    const where: any = {
      status: 'APPROVED', // Only show approved pins
    };

    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (franchiseId) {
      where.franchiseId = franchiseId;
    }

    if (setId) {
      where.sets = {
        some: {
          setId,
        },
      };
    }

    if (isLimitedEdition === 'true') {
      where.isLimitedEdition = true;
    }

    const [pins, total] = await Promise.all([
      prisma.pin.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          description: true,
          releaseYear: true,
          isLimitedEdition: true,
          editionSize: true,
          manufacturer: true,
          finish: true,
          colorway: true,
          dimensions: true,
          photos: {
            select: {
              id: true,
              url: true,
              alt: true,
            },
            orderBy: { createdAt: 'asc' },
          },
          franchise: {
            select: {
              id: true,
              name: true,
            },
          },
          characters: {
            select: {
              character: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
          sets: {
            where: { set: { status: 'APPROVED' } }, // never unpublished sets
            select: {
              set: {
                select: {
                  id: true,
                  name: true,
                  year: true,
                },
              },
            },
          },
          tags: {
            select: {
              tag: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      }),
      prisma.pin.count({ where }),
    ]);

    return NextResponse.json({
      pins,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    logError('[PINS PUBLIC] Error fetching pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
