/**
 * CATALOG PINS API
 * ================
 * Pins are the shared catalog. A user's own copy of a pin is a
 * CollectionItem (see /api/collection).
 *
 * ENDPOINTS:
 * - GET  /api/pins - Search the catalog (filters, pagination); each pin
 *                    carries `myItems`, the caller's own copies of it
 * - POST /api/pins - Submit a new catalog pin (PENDING) together with the
 *                    submitter's collection item
 *
 * VISIBILITY (src/lib/pin-access.ts):
 * - Users see approved pins plus their own submissions
 * - Moderators/Admins see everything
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { pinSetsFor } from '@/lib/set-access';
import { SetSubmissionError, pinSetLinks } from '@/lib/set-submission';
import { createPinSchema, pinFilterSchema } from '@/lib/validations';
import { unknownPinRelation } from '@/lib/pin-relations';
import { isUpcUniqueViolation, upcConflict, upcTakenResponse } from '@/lib/pin-upc';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { isStaff, visiblePinsWhere } from '@/lib/pin-access';
import { pinFor } from '@/lib/pin-response';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { lockSets, lockedTransaction } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';

// ============================================
// GET /api/pins - List Pins with Filters
// ============================================

/**
 * Fetches pins from the database with various filtering options.
 *
 * QUERY PARAMETERS:
 * - search: Text search in title, description, backstampText
 * - releaseYear: Filter by specific year
 * - isLimitedEdition: Limited (true) or open (false) edition pins
 * - manufacturer: Filter by manufacturer name (whole name, any case)
 * - mine: 'owned', 'wishlist' or 'notOwned', by the caller's own collection
 * - franchiseId: Filter by franchise ID
 * - setId: Filter by set ID
 * - characterId: Filter by character ID
 * - tagId: Filter by tag ID
 * - minEditionSize/maxEditionSize: Filter by edition size range
 * - page: Pagination page number (default: 1)
 * - limit: Items per page (default: 20)
 * - sortBy: Field to sort by (default: createdAt)
 * - sortOrder: asc or desc (default: desc)
 * - status: Pin status (MODERATOR/ADMIN only)
 *
 * RETURNS:
 * {
 *   pins: Pin[],
 *   pagination: { page, limit, total, totalPages }
 * }
 */
export async function GET(req: NextRequest) {
  try {
    // ----------------------------------------
    // AUTHENTICATION CHECK
    // ----------------------------------------
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);

    // ----------------------------------------
    // PARSE AND VALIDATE QUERY PARAMETERS
    // Uses Zod schema for type safety and validation
    // ----------------------------------------
    const parsedFilters = pinFilterSchema.safeParse({
      search: searchParams.get('search') || undefined,
      releaseYear: searchParams.get('releaseYear') ? parseInt(searchParams.get('releaseYear')!) : undefined,
      isLimitedEdition: { true: true, false: false }[searchParams.get('isLimitedEdition') ?? ''],
      manufacturer: searchParams.get('manufacturer') || undefined,
      mine: searchParams.get('mine') || undefined,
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
    if (!parsedFilters.success) {
      return NextResponse.json({ error: 'Invalid filters' }, { status: 400 });
    }
    const filters = parsedFilters.data;

    // ----------------------------------------
    // BUILD WHERE CLAUSE
    // Dynamically constructs Prisma query based on filters
    // ----------------------------------------
    // Conditions are ANDed so the visibility rule and the text search
    // (both use OR) can't overwrite each other
    const and: any[] = [visiblePinsWhere(session.user)];
    const where: any = { AND: and };

    // Staff can narrow to one status (e.g. the moderation queue)
    const statusParam = searchParams.get('status');
    if (isStaff(session.user) && statusParam && ['PENDING', 'APPROVED', 'REJECTED', 'PENDING_DELETION'].includes(statusParam)) {
      where.status = statusParam;
    }

    // TEXT SEARCH - searches across title, description, and backstamp
    if (filters.search) {
      and.push({ OR: [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
        { backstampText: { contains: filters.search, mode: 'insensitive' } },
      ] });
    }

    // YEAR FILTER
    if (filters.releaseYear) {
      where.releaseYear = filters.releaseYear;
    }

    // LIMITED EDITION FILTER
    if (filters.isLimitedEdition !== undefined) {
      where.isLimitedEdition = filters.isLimitedEdition;
    }

    // MANUFACTURER FILTER (case-insensitive)
    if (filters.manufacturer) {
      where.manufacturer = { equals: filters.manufacturer, mode: 'insensitive' };
    }

    // MY PINS FILTER - the caller's own collection only
    if (filters.mine) {
      const kind = filters.mine === 'wishlist' ? 'WISHLIST' : 'OWNED';
      const match = { userId: session.user.id, kind };
      where.collectionItems = filters.mine === 'notOwned' ? { none: match } : { some: match };
    }

    // FRANCHISE FILTER
    if (filters.franchiseId) {
      where.franchiseId = filters.franchiseId;
    }

    // SET FILTER - uses relation to check if pin belongs to a set
    if (filters.setId) {
      where.sets = {
        some: { setId: filters.setId },
      };
    }

    // CHARACTER FILTER - uses relation to check if pin features a character
    if (filters.characterId) {
      where.characters = {
        some: { characterId: filters.characterId },
      };
    }

    // TAG FILTER - uses relation to check if pin has a tag
    if (filters.tagId) {
      where.tags = {
        some: { tagId: filters.tagId },
      };
    }

    // EDITION SIZE RANGE FILTER
    if (filters.minEditionSize !== undefined || filters.maxEditionSize !== undefined) {
      where.editionSize = {};
      if (filters.minEditionSize) where.editionSize.gte = filters.minEditionSize;
      if (filters.maxEditionSize) where.editionSize.lte = filters.maxEditionSize;
    }

    // ----------------------------------------
    // PAGINATION CALCULATION
    // ----------------------------------------
    const skip = (filters.page - 1) * filters.limit;

    // ----------------------------------------
    // DATABASE QUERIES
    // Run count and data fetch in parallel for efficiency
    // ----------------------------------------
    const total = await prisma.pin.count({ where });

    const pins = await prisma.pin.findMany({
      where,
      skip,
      take: filters.limit,
      // Pins without a year or edition size go last in either direction. The id
      // settles ties, so a pin can't repeat or go missing between pages.
      orderBy: [
        filters.sortBy === 'releaseYear' || filters.sortBy === 'editionSize'
          ? { [filters.sortBy]: { sort: filters.sortOrder, nulls: 'last' } }
          : { [filters.sortBy]: filters.sortOrder },
        { id: 'asc' },
      ],
      // Include related data for display
      include: {
        photos: {
          take: 1,                    // Only fetch first photo for list view
          orderBy: { createdAt: 'asc' },
        },
        franchise: true,              // Include franchise details
        sets: pinSetsFor(session.user), // sets this viewer may see, public fields only
        characters: {
          include: { character: true }, // Include character details
        },
        tags: {
          include: { tag: true },     // Include tag details
        },
        // Only the caller's own copies, never anyone else's
        collectionItems: {
          where: { userId: session.user.id },
          select: { id: true, kind: true, quantity: true },
        },
      },
    });

    // ----------------------------------------
    // RETURN RESPONSE
    // ----------------------------------------
    return NextResponse.json({
      pins: pins.map(({ collectionItems, ...pin }) => ({ ...pinFor(pin, session.user), myItems: collectionItems })),
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.ceil(total / filters.limit),
      },
    });
  } catch (error) {
    logError('Error fetching pins', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// ============================================
// POST /api/pins - Create New Pin
// ============================================

/**
 * Creates a new pin in the database.
 *
 * WORKFLOW:
 * 1. Validate input data using Zod schema
 * 2. Check for duplicate UPC/SKU (if provided)
 * 3. Check for similar pins (by title + manufacturer) to prevent duplicates
 * 4. Create pin with all related data (photos, sets, characters, tags, etc.)
 * 5. Set status to 'PENDING' for moderation
 *
 * REQUEST BODY:
 * - title: string (required)
 * - description: string
 * - releaseDate: string (ISO date)
 * - releaseYear: number
 * - manufacturer: string
 * - backstampText: string
 * - isLimitedEdition: boolean
 * - editionSize: number
 * - finish: string
 * - colorway: string
 * - dimensions: string
 * - weight: string
 * - priceOriginal: number
 * - upcSku: string
 * - franchiseId: string
 * - setIds: string[]
 * - characterIds: string[]
 * - tagIds: string[]
 * - photoUrls: string[]
 * - item: the submitter's own copy (kind, quantity, condition, notes,
 *         source, location, acquiredAt, pricePaid); defaults to one owned copy
 *
 * RESPONSES:
 * - 201: Pin created successfully (pending moderation)
 * - 200: Warning - similar pins found (user should verify)
 * - 400: Validation failed
 * - 401: Unauthorized
 * - 409: Duplicate UPC/SKU
 * - 500: Internal server error
 */
export async function POST(req: NextRequest) {
  try {
    // ----------------------------------------
    // AUTHENTICATION CHECK
    // ----------------------------------------
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // At most 60 new pins an hour per user (a full "Add many" batch is 20)
    const limited = await rateLimit('create-pin-user', session.user.id, 60, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    // ----------------------------------------
    // VALIDATE REQUEST BODY
    // ----------------------------------------
    const body = await req.json().catch(() => null);
    const validated = createPinSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const data = validated.data;

    // Unknown franchise, character or tag ids: 400, not a failed write
    const unknown = await unknownPinRelation(data);
    if (unknown) {
      return NextResponse.json({ error: unknown }, { status: 400 });
    }

    // Photos must be images this user uploaded to our Cloudinary folder
    if (data.photoUrls?.some((url) => !isOwnCloudinaryUrl(url, session.user.id))) {
      return NextResponse.json({ error: 'Invalid photo URL' }, { status: 400 });
    }
    if (data.item?.photoUrl && !isOwnCloudinaryUrl(data.item.photoUrl, session.user.id)) {
      return NextResponse.json({ error: 'Invalid photo URL' }, { status: 400 });
    }

    // ----------------------------------------
    // DUPLICATE CHECK: UPC/SKU
    // If a UPC/SKU is provided, ensure it's unique in the database
    // ----------------------------------------
    // The same answer whoever holds the code (see pin-upc.ts)
    const upcTaken = await upcConflict(data.upcSku, session.user);
    if (upcTaken) return upcTaken;

    // ----------------------------------------
    // SIMILARITY CHECK: Title + Manufacturer
    // Warn user if similar pins exist to prevent accidental duplicates
    // This is a soft check - user can proceed if they confirm
    // ----------------------------------------
    if (data.title && data.manufacturer && !data.confirmNotDuplicate) {
      const similarPins = await prisma.pin.findMany({
        where: {
          AND: [
            { title: { contains: data.title, mode: 'insensitive' } },
            { manufacturer: { contains: data.manufacturer, mode: 'insensitive' } },
            visiblePinsWhere(session.user), // never reveal others' pending pins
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
        // Return warning with similar pins - frontend can show dialog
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

    // ----------------------------------------
    // BUILD CREATE DATA OBJECT
    // Prepare all fields for Prisma create operation
    // ----------------------------------------
    const createData: any = {
      // Basic pin information
      title: data.title,
      description: data.description || null,
      releaseDate: data.releaseDate ? new Date(data.releaseDate) : null,
      releaseYear: data.releaseYear || null,
      manufacturer: data.manufacturer || null,
      backstampText: data.backstampText || null,

      // Edition information
      isLimitedEdition: data.isLimitedEdition,
      editionSize: data.editionSize || null,

      // Physical characteristics
      finish: data.finish || null,
      colorway: data.colorway || null,
      dimensions: data.dimensions || null,
      weight: data.weight || null,

      // Pricing and identification
      priceOriginal: data.priceOriginal || null,
      upcSku: data.upcSku || null,

      // Relationships
      franchiseId: data.franchiseId || null,

      // Metadata
      createdById: session.user.id,    // Track who created this pin
      status: 'PENDING',               // All new pins start as pending moderation
    };

    // ----------------------------------------
    // THE SUBMITTER'S OWN COPY
    // Created in the same write as the pin, so a submitted pin is always
    // in its submitter's collection (or wishlist)
    // ----------------------------------------
    // ("Catalog only" from Add many skips it: the pin is still pending and
    // its submitter can still see and edit it, as pin-access.ts allows.)
    if (data.catalogOnly && data.item) {
      return NextResponse.json({ error: 'A catalog-only pin cannot include a collection item' }, { status: 400 });
    }
    const item = data.item ?? { kind: 'OWNED' as const, quantity: 1 };
    if (!data.catalogOnly) createData.collectionItems = {
      create: {
        userId: session.user.id,
        kind: item.kind,
        quantity: item.quantity,
        condition: item.condition ?? null,
        notes: item.notes || null,
        photoUrl: item.photoUrl || null,
        source: item.source || null,
        location: item.location || null,
        acquiredAt: item.acquiredAt ? new Date(item.acquiredAt) : null,
        pricePaid: item.pricePaid ?? null,
      },
    };

    // ----------------------------------------
    // ADD SET RELATIONSHIPS (if provided)
    // Creates junction table entries for pin-set relationships
    // ----------------------------------------
    // (done in the transaction below, once the sets are locked)
    const setIds = data.setIds ?? [];

    // ----------------------------------------
    // ADD CHARACTER RELATIONSHIPS (if provided)
    // Creates junction table entries for pin-character relationships
    // ----------------------------------------
    if (data.characterIds && data.characterIds.length > 0) {
      createData.characters = {
        create: data.characterIds.map(characterId => ({
          character: { connect: { id: characterId } },
        })),
      };
    }

    // ----------------------------------------
    // ADD TAG RELATIONSHIPS (if provided)
    // Creates junction table entries for pin-tag relationships
    // ----------------------------------------
    if (data.tagIds && data.tagIds.length > 0) {
      createData.tags = {
        create: data.tagIds.map(tagId => ({
          tag: { connect: { id: tagId } },
        })),
      };
    }

    // ----------------------------------------
    // ADD PHOTOS (if provided)
    // Creates photo records linked to this pin
    // ----------------------------------------
    if (data.photoUrls && data.photoUrls.length > 0) {
      createData.photos = {
        create: data.photoUrls.map(url => ({ url, uploadedById: session.user.id })),
      };
    }

    // ----------------------------------------
    // CREATE PIN IN DATABASE
    // Uses nested create to handle all relationships in one transaction
    // ----------------------------------------
    // Lock order (src/lib/pin-lock.ts): the sets the pin goes into, so none
    // can change status or be removed between the check and the links; the
    // checks then run on the sets as they are now.
    const pin = await lockedTransaction(async (tx) => {
      if (setIds.length > 0) {
        await lockSets(tx, setIds, 'share');
        createData.sets = { create: await pinSetLinks(setIds, session.user, [], tx) };
      }
      return tx.pin.create({
        data: createData,
        // Include all related data in response
        include: {
          photos: true,
          franchise: true,
          sets: pinSetsFor(session.user),
          characters: {
            include: { character: true },
          },
          tags: {
            include: { tag: true },
          },
          collectionItems: {
            where: { userId: session.user.id },
          },
        },
      });
    });

    // ----------------------------------------
    // RETURN SUCCESS RESPONSE
    // ----------------------------------------
    const { collectionItems, ...created } = pin;
    return NextResponse.json({
      pin: { ...pinFor(created, session.user), myItems: collectionItems },
      message: data.catalogOnly
        ? 'Pin submitted for moderation. It was not added to your collection or wishlist.'
        : `Pin submitted for moderation and added to your ${item.kind === 'WISHLIST' ? 'wishlist' : 'collection'}.`,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof SetSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    // Another request took the UPC/SKU between the check and the write
    if (isUpcUniqueViolation(error)) return upcTakenResponse();
    const conflict = lockErrorResponse(error);
    if (conflict) return conflict;
    logError('Error creating pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
