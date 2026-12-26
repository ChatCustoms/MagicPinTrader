import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

// GET /api/users?page=&q= - the user list for the Users page (staff only),
// 50 at a time, newest first.
//
// Moderators see only what they need to recognise someone: name, photo,
// role, join date and counts. Emails and sign-up verification are personal
// details only admins see (admins also manage accounts and roles). The
// search matches names, and for admins emails too.
const USERS_PAGE_SIZE = 50;

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
  q: z.string().trim().max(100).catch(''),
});

const forStaff = {
  id: true,
  name: true,
  role: true,
  profileImage: true,
  createdAt: true,
  _count: { select: { pinsCreated: true, collectionItems: true } },
} satisfies Prisma.UserSelect;

const forAdmins = { ...forStaff, email: true, emailVerifiedAt: true } satisfies Prisma.UserSelect;

export async function GET(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (session.user.role !== 'ADMIN' && session.user.role !== 'MODERATOR') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const admin = session.user.role === 'ADMIN';

    const sp = req.nextUrl.searchParams;
    const { page, q } = querySchema.parse({ page: sp.get('page') ?? undefined, q: sp.get('q') ?? undefined });

    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            ...(admin ? [{ email: { contains: q, mode: 'insensitive' as const } }] : []),
          ],
        }
      : {};

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: admin ? forAdmins : forStaff,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * USERS_PAGE_SIZE,
        take: USERS_PAGE_SIZE,
      }),
      prisma.user.count({ where }),
    ]);

    return NextResponse.json({
      users,
      pagination: { page, limit: USERS_PAGE_SIZE, total, totalPages: Math.max(1, Math.ceil(total / USERS_PAGE_SIZE)) },
    });
  } catch (error) {
    logError('[USERS] Error fetching users', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
