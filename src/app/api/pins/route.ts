import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createPinSchema, pinFilterSchema } from '@/lib/validations';

// GET /api/pins - List pins with filters and pagination
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);

    // Parse and validate query parameters
    const filters = pinFilterSchema.parse({
      search: searchParams.get('search') || undefined,
      releaseYear: searchParams.get('releaseYear') ? parseInt(searchParams.get('releaseYear')!) : undefined,
      isLimitedEdition: searchParams.get('isLimitedEdition') === 'true' ? true : undefined,
      manufacturer: searchParams.get('manufacturer') || undefined,
      franchiseId: searchParams.get('franchiseId') || undefined,
      setId: searchParams.get('setId') || undefined,
      characterId: searchParams.get('characterId') || undefined,
      tagId: searchParams.get('tagId') || undefined,
      minEditionSize: searchParams.get('minEditionSize') ? parseInt(searchParams.get('minEditionSize')!) : undefined,
      maxEditionSize: searchParams.get('maxEditionSize') ? parseInt(searchParams.get('maxEditionSize')!) : undefined,
      page: searchParams.get('page') ? parseInt(searchParams.get('page')!) : 1,
      limit: searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : 20,
      sortBy: (searchParams.get('sortBy') as any) || 'createdAt',
      sortOrder: (searchParams.get('sortOrder') as any) || 'desc',
    });

    // Build where clause
    const where: any = {};

    // Only show approved pins to regular users
    if (session?.user?.role === 'ADMIN' || session?.user?.role === 'MODERATOR') {
      // Moderators and admins can see all pins
      if (searchParams.get('status')) {
        where.status = searchParams.get('status');
      }
    } else {
      // Regular users only see approved pins
      where.status = 'APPROVED';
    }

    if (filters.search) {
      where.OR = [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
        { backstampText: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    if (filters.releaseYear) {
      where.releaseYear = filters.releaseYear;
    }

    if (filters.isLimitedEdition !== undefined) {
      where.isLimitedEdition = filters.isLimitedEdition;
    }

    if (filters.manufacturer) {
      where.manufacturer = { contains: filters.manufacturer, mode: 'insensitive' };
    }

    if (filters.franchiseId) {
      where.franchiseId = filters.franchiseId;
    }

    if (filters.setId) {
      where.sets = {
        some: { setId: filters.setId },
      };
    }

    if (filters.characterId) {
      where.characters = {
        some: { characterId: filters.characterId },
      };
    }

    if (filters.tagId) {
      where.tags = {
        some: { tagId: filters.tagId },
      };
    }

    if (filters.minEditionSize !== undefined || filters.maxEditionSize !== undefined) {
      where.editionSize = {};
      if (filters.minEditionSize) where.editionSize.gte = filters.minEditionSize;
      if (filters.maxEditionSize) where.editionSize.lte = filters.maxEditionSize;
    }

    // Calculate pagination
    const skip = (filters.page - 1) * filters.limit;

    // Get total count
    const total = await prisma.pin.count({ where });

    // Get pins
    const pins = await prisma.pin.findMany({
      where,
      skip,
      take: filters.limit,
      orderBy: { [filters.sortBy]: filters.sortOrder },
      include: {
        photos: {
          take: 1,
          orderBy: { createdAt: 'asc' },
        },
        franchise: true,
        sets: {
          include: { set: true },
        },
        characters: {
          include: { character: true },
        },
        tags: {
          include: { tag: true },
        },
        acquisition: true,
        tradeListings: {
          where: { userId: session.user.id },
          take: 1,
        },
      },
    });

    return NextResponse.json({
      pins,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.ceil(total / filters.limit),
      },
    });
  } catch (error) {
    console.error('Error fetching pins:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/pins - Create a new pin
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = createPinSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.errors },
        { status: 400 }
      );
    }

    const data = validated.data;

    // Check for duplicate UPC/SKU if provided
    if (data.upcSku) {
      const existing = await prisma.pin.findUnique({
        where: { upcSku: data.upcSku },
        select: {
          id: true,
          title: true,
          manufacturer: true,
          status: true,
        },
      });
      if (existing) {
        return NextResponse.json(
          {
            error: 'Pin with this UPC/SKU already exists',
            existingPin: existing,
          },
          { status: 409 }
        );
      }
    }

    // Check for similar pins by title and manufacturer
    if (data.title && data.manufacturer) {
      const similarPins = await prisma.pin.findMany({
        where: {
          AND: [
            { title: { contains: data.title, mode: 'insensitive' } },
            { manufacturer: { contains: data.manufacturer, mode: 'insensitive' } },
          ],
          status: { in: ['PENDING', 'APPROVED'] }, // Don't show rejected pins
        },
        select: {
          id: true,
          title: true,
          manufacturer: true,
          releaseYear: true,
          status: true,
        },
        take: 5,
      });

      if (similarPins.length > 0) {
        return NextResponse.json(
          {
            warning: 'Similar pins found',
            similarPins,
            message: 'Please verify this is not a duplicate before proceeding',
          },
          { status: 200 }
        );
      }
    }

    // Create pin with nested relations
    const pin = await prisma.pin.create({
      data: {
        title: data.title,
        description: data.description || null,
        releaseDate: data.releaseDate ? new Date(data.releaseDate) : null,
        releaseYear: data.releaseYear || null,
        manufacturer: data.manufacturer || null,
        backstampText: data.backstampText || null,
        isLimitedEdition: data.isLimitedEdition,
        editionSize: data.editionSize || null,
        finish: data.finish || null,
        colorway: data.colorway || null,
        dimensions: data.dimensions || null,
        weight: data.weight || null,
        priceOriginal: data.priceOriginal || null,
        upcSku: data.upcSku || null,
        franchiseId: data.franchiseId || null,
        createdById: session.user.id,
        status: 'PENDING', // All new pins are pending moderation

        // Create acquisition if provided
        ...(data.acquisition && {
          acquisition: {
            create: {
              source: data.acquisition.source || null,
              location: data.acquisition.location || null,
              date: data.acquisition.date ? new Date(data.acquisition.date) : null,
              pricePaid: data.acquisition.pricePaid || null,
              notes: data.acquisition.notes || null,
            },
          },
        }),

        // Connect sets
        ...(data.setIds && data.setIds.length > 0 && {
          sets: {
            create: data.setIds.map(setId => ({
              set: { connect: { id: setId } },
            })),
          },
        }),

        // Connect characters
        ...(data.characterIds && data.characterIds.length > 0 && {
          characters: {
            create: data.characterIds.map(characterId => ({
              character: { connect: { id: characterId } },
            })),
          },
        }),

        // Connect tags
        ...(data.tagIds && data.tagIds.length > 0 && {
          tags: {
            create: data.tagIds.map(tagId => ({
              tag: { connect: { id: tagId } },
            })),
          },
        }),

        // Create photos
        ...(data.photoUrls && data.photoUrls.length > 0 && {
          photos: {
            create: data.photoUrls.map(url => ({ url })),
          },
        }),
      },
      include: {
        photos: true,
        franchise: true,
        sets: {
          include: { set: true },
        },
        characters: {
          include: { character: true },
        },
        tags: {
          include: { tag: true },
        },
        acquisition: true,
      },
    });

    return NextResponse.json({
      pin,
      message: 'Pin submitted for moderation. You will be notified once it is reviewed.',
    }, { status: 201 });
  } catch (error) {
    console.error('Error creating pin:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
