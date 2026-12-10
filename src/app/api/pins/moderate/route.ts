import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { logError } from '@/lib/log';
import { isUnnamedPin } from '@/lib/unnamed-pin';

const moderatePinSchema = z.object({
  pinId: z.string(),
  action: z.enum(['APPROVE', 'REJECT']),
  notes: z.string().optional(),
  // Lets staff name an "Unnamed pin" (from Add many) as they approve it
  title: z.string().trim().min(1).max(200).optional(),
});

// POST /api/pins/moderate - Approve or reject a pin (moderators/admins only)
export async function POST(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check if user is a moderator or admin
    if (session.user.role !== 'MODERATOR' && session.user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Forbidden - Moderator access required' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const validated = moderatePinSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { pinId, action, notes, title } = validated.data;

    // Check if pin exists
    const pin = await prisma.pin.findUnique({
      where: { id: pinId },
      include: {
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    if (!pin) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }

    // Pins added without a name stay out of the catalog until named
    if (action === 'APPROVE' && isUnnamedPin(title ?? pin.title)) {
      return NextResponse.json(
        { error: 'Give this pin a name (Edit) before approving it' },
        { status: 400 }
      );
    }

    // Update pin status
    const updatedPin = await prisma.pin.update({
      where: { id: pinId },
      data: {
        status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        ...(title && { title }),
        moderatedById: session.user.id,
        moderatedAt: new Date(),
        moderationNotes: notes || null,
      },
      include: {
        photos: true,
        franchise: true,
        characters: {
          include: {
            character: true,
          },
        },
        sets: {
          include: {
            set: true,
          },
        },
        tags: {
          include: {
            tag: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        moderatedBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    // TODO: Send notification to pin creator
    // You can add email notification or in-app notification here

    return NextResponse.json({
      pin: updatedPin,
      message: `Pin ${action === 'APPROVE' ? 'approved' : 'rejected'} successfully`,
    });
  } catch (error) {
    logError('Error moderating pin', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

const queueStatus = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'PENDING_DELETION']);

// GET /api/pins/moderate - Get pins pending moderation (moderators/admins only)
export async function GET(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check if user is a moderator or admin
    if (session.user.role !== 'MODERATOR' && session.user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Forbidden - Moderator access required' },
        { status: 403 }
      );
    }

    // Unknown or out-of-range values fall back to the defaults
    const { searchParams } = new URL(req.url);
    const status = queueStatus.catch('PENDING').parse(searchParams.get('status') ?? undefined);
    const limit = z.coerce.number().int().min(1).max(100).catch(50).parse(searchParams.get('limit') ?? undefined);
    const offset = z.coerce.number().int().min(0).catch(0).parse(searchParams.get('offset') ?? undefined);

    const [pins, total] = await Promise.all([
      prisma.pin.findMany({
        where: {
          status,
          duplicateOfId: null, // merged pins are only a record
        },
        include: {
          photos: true,
          franchise: true,
          characters: {
            include: {
              character: true,
            },
          },
          sets: {
            include: {
              set: true,
            },
          },
          tags: {
            include: {
              tag: true,
            },
          },
          createdBy: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
          moderatedBy: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: {
          createdAt: 'asc', // Oldest first for moderation queue
        },
        take: limit,
        skip: offset,
      }),
      prisma.pin.count({
        where: {
          status,
          duplicateOfId: null, // merged pins are only a record
        },
      }),
    ]);

    return NextResponse.json({
      pins,
      total,
      limit,
      offset,
    });
  } catch (error) {
    logError('Error fetching moderation queue', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
