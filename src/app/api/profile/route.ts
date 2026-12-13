import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { logError } from '@/lib/log';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';
import { compare } from 'bcryptjs';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { deleteUserAccount, DeleteUserError, longestStandingAdmin } from '@/lib/delete-user';

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  // null removes the picture
  profileImage: z.string().nullable().optional(),
  // Let traders see my wishlist on their Matches tab
  shareWishlist: z.boolean().optional(),
  // Trade offer emails (on by default) and the daily matches email (opt-in)
  emailAlerts: z.boolean().optional(),
  matchDigest: z.boolean().optional(),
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
        shareWishlist: true,
        emailAlerts: true,
        matchDigest: true,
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
    const current =
      data.profileImage !== undefined
        ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { profileImage: true } })
        : null;
    if (typeof data.profileImage === 'string') {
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
        ...(data.shareWishlist !== undefined && { shareWishlist: data.shareWishlist }),
        ...(data.emailAlerts !== undefined && { emailAlerts: data.emailAlerts }),
        // Turning the daily email on starts from now (no backlog of old listings)
        ...(data.matchDigest !== undefined && { matchDigest: data.matchDigest, ...(data.matchDigest && { matchDigestSentAt: new Date() }) }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        profileImage: true,
        role: true,
        shareWishlist: true,
        emailAlerts: true,
        matchDigest: true,
      },
    });

    // The replaced or removed picture's file is no longer needed
    if (current?.profileImage && current.profileImage !== user.profileImage) {
      deleteFilesLater([current.profileImage]);
    }

    return NextResponse.json(user);
  } catch (error) {
    logError('Error updating profile', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/profile - delete your own account. Body: { password }
// Catalog pins you submitted pass to the longest-standing admin; see
// src/lib/delete-user.ts.
const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });

export async function DELETE(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Password guesses: same allowance as signing in
    const limited = await rateLimit('delete-account-user', session.user.id, 5, 15 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const parsed = deleteAccountSchema.safeParse(await req.json().catch(() => ({})));
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { hashedPassword: true },
    });
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!parsed.success || !(await compare(parsed.data.password, user.hashedPassword))) {
      return NextResponse.json({ error: 'Incorrect password' }, { status: 400 });
    }

    const newOwner = await longestStandingAdmin(session.user.id);
    if (!newOwner) {
      return NextResponse.json({ error: 'The last admin cannot be deleted' }, { status: 400 });
    }

    const files = await deleteUserAccount(session.user.id, newOwner);
    deleteFilesLater(files);
    return NextResponse.json({ message: 'Your account has been deleted' });
  } catch (error) {
    if (error instanceof DeleteUserError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logError('Error deleting own account', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
