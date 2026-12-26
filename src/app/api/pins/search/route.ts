import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';

// At most 20 suggestions (larger requests get 20); a limit that isn't a
// positive whole number is a 400. Merged-away pins are left out.
const MAX_LIMIT = 20;
const limitSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1))
  .optional()
  .transform((v) => Math.min(v ?? 10, MAX_LIMIT));

// GET /api/pins/search - Search for pins with autocomplete
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 600 searches an hour per user (the add-pin form searches as you type)
    const limited = await rateLimit('pin-search-user', session.user.id, 600, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q')?.trim().slice(0, 100);
    const parsedLimit = limitSchema.safeParse(searchParams.get('limit') ?? undefined);
    if (!parsedLimit.success) {
      return NextResponse.json({ error: 'Invalid limit' }, { status: 400 });
    }
    const limit = parsedLimit.data;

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
        duplicateOfId: null, // never pins merged into another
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
