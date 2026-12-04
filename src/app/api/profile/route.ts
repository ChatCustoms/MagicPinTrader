import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { logError } from '@/lib/log';

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  // null removes the picture
  profileImage: z.string().nullable().optional(),
});

// GET /api/profile - Get current user profile
export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        profileImage: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json(user);
  } catch (error) {
    logError('Error fetching profile', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH /api/profile - Update current user profile
export async function PATCH(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const validated = updateProfileSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }

    const data = validated.data;

    // A new picture must be one this user uploaded to our Cloudinary folder.
    // Re-sending the current value unchanged is allowed.
    if (typeof data.profileImage === 'string') {
      const current = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { profileImage: true },
      });
      if (
        data.profileImage !== current?.profileImage &&
        !isOwnCloudinaryUrl(data.profileImage, session.user.id)
      ) {
        return NextResponse.json({ error: 'Invalid profile image' }, { status: 400 });
      }
    }

    const user = await prisma.user.update({
      where: { id: session.user.id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.profileImage !== undefined && { profileImage: data.profileImage }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        profileImage: true,
        role: true,
      },
    });

    return NextResponse.json(user);
  } catch (error) {
    logError('Error updating profile', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
