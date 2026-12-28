/**
 * DELETE /api/users/[id] - delete a user account (ADMIN only)
 * Body: { confirmEmail } - must be the user's email, as typed by the admin.
 * The admin takes over the user's catalog pins; see src/lib/delete-user.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { deleteUserAccount, DeleteUserError } from '@/lib/delete-user';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';

const bodySchema = z.object({ confirmEmail: z.string().trim().toLowerCase().max(320) });

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden - Only admins can delete users' }, { status: 403 });
    }

    const { id } = await params;
    if (id === session.user.id) {
      return NextResponse.json(
        { error: 'Delete your own account from your Profile page' },
        { status: 400 }
      );
    }

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    const user = await prisma.user.findUnique({ where: { id }, select: { email: true } });
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    if (!parsed.success || parsed.data.confirmEmail !== user.email.toLowerCase()) {
      return NextResponse.json({ error: 'The email typed does not match this user' }, { status: 400 });
    }

    const files = await deleteUserAccount(id, session.user.id);
    deleteFilesLater(files);
    return NextResponse.json({ message: 'User deleted' });
  } catch (error) {
    if (error instanceof DeleteUserError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logError('[USERS] Error deleting user', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
