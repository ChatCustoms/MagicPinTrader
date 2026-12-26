import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { getClientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';

// GET /api/pins/public - approved catalog pins for the signed-out home page
// (no sign-in). Bounded so nobody can pull the whole catalog in one request:
// at most 48 per page (larger requests get 48) and page 1000; a page or
// limit that isn't a positive whole number is a 400. Merged-away pins are
// left out, as in the signed-in catalog.
const MAX_LIMIT = 48;
const MAX_PAGE = 1000;

const positiveInt = (fallback: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1))
    .optional()
    .transform((v) => v ?? fallback);

const querySchema = z.object({
  page: positiveInt(1).pipe(z.number().max(MAX_PAGE)),
  limit: positiveInt(12).transform((v) => Math.min(v, MAX_LIMIT)),
  search: z.string().trim().max(100).optional(),
  franchiseId: z.string().max(100).optional(),
  setId: z.string().max(100).optional(),
  isLimitedEdition: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    // 300 requests per 10 minutes per IP: plenty for browsing the home page
    const limited = await rateLimit('public-pins-ip', getClientIp(req.headers), 300, 10 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const sp = req.nextUrl.searchParams;
    const parsed = querySchema.safeParse(Object.fromEntries([...sp.keys()].map((k) => [k, sp.get(k) ?? undefined])));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid page, limit or search' }, { status: 400 });
    }
    const { page, limit, search, franchiseId, setId, isLimitedEdition } = parsed.data;

    const skip = (page - 1) * limit;

    const where: Prisma.PinWhereInput = {
      status: 'APPROVED', // Only show approved pins
      duplicateOfId: null, // never pins merged into another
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
