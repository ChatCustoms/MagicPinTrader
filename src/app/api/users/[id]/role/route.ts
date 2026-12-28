import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { AdminGuardError, lockAdminMembership, otherAdmins, requireCurrentAdmin } from '@/lib/admin-guard';
import { TRY_AGAIN, isLockConflict, lockedTransaction } from '@/lib/pin-lock';
import { z } from 'zod';
import { logError } from '@/lib/log';

const roleSchema = z.object({
  role: z.enum(['USER', 'MODERATOR', 'ADMIN']),
});

// PATCH /api/users/[id]/role - Update user role (ADMIN only)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Only ADMIN can change roles
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Forbidden - Only admins can change user roles' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const validated = roleSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Invalid role', details: validated.error.issues },
        { status: 400 }
      );
    }

    const { role } = validated.data;
    const { id: userId } = await params;

    // Prevent admin from changing their own role
    if (userId === session.user.id) {
      return NextResponse.json(
        { error: 'You cannot change your own role' },
        { status: 400 }
      );
    }

    // One admin-changing operation at a time (admin-guard.ts): the caller must
    // still be an admin, and an admin is only demoted if another remains
    const updatedUser = await lockedTransaction(async (tx) => {
      await lockAdminMembership(tx);
      await requireCurrentAdmin(tx, session.user.id, 'Forbidden - Only admins can change user roles');
      const target = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
      if (!target) throw new AdminGuardError('User not found', 404);
      if (target.role === 'ADMIN' && role !== 'ADMIN' && (await otherAdmins(tx, userId)) === 0) {
        throw new AdminGuardError('The last admin cannot be demoted', 400);
      }
      return tx.user.update({
        where: { id: userId },
        data: { role },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          profileImage: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });

    return NextResponse.json({
      message: 'User role updated successfully',
      user: updatedUser,
    });
  } catch (error) {
    if (error instanceof AdminGuardError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('[USERS] Error updating user role', error);

    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
