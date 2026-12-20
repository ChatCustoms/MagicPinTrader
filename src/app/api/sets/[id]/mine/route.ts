/**
 * MY SETS: the sets a user keeps track of (private to them)
 * - PUT    /api/sets/[id]/mine  add the set to my sets (doing it twice is fine)
 * - DELETE /api/sets/[id]/mine  take it off (also fine if it wasn't there)
 * Only sets the user can see can be added. Neither changes the user's
 * collection or wishlist.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canSeeSet } from '@/lib/set-access';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';

type Context = { params: Promise<{ id: string }> };

async function start(context: Context) {
  const session = await auth();
  if (!session?.user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const limited = await rateLimit('my-sets-user', session.user.id, 300, 60 * 60);
  if (!limited.ok) return { error: tooManyRequests(limited.retryAfterSeconds) };
  return { user: session.user, id: (await context.params).id };
}

export async function PUT(_req: NextRequest, context: Context) {
  try {
    const s = await start(context);
    if (s.error) return s.error;
    const set = await prisma.set.findUnique({ where: { id: s.id }, select: { status: true, createdById: true } });
    // Archived sets can't be added (staff can see them, but not track them)
    if (!set || set.status === 'ARCHIVED' || !canSeeSet(set, s.user)) {
      return NextResponse.json({ error: 'Set not found' }, { status: 404 });
    }
    await prisma.userSet.upsert({
      where: { userId_setId: { userId: s.user.id, setId: s.id } },
      create: { userId: s.user.id, setId: s.id },
      update: {},
    });
    return NextResponse.json({ inMySets: true });
  } catch (error) {
    logError('Error adding to my sets', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, context: Context) {
  try {
    const s = await start(context);
    if (s.error) return s.error;
    // Only ever the caller's own row
    await prisma.userSet.deleteMany({ where: { userId: s.user.id, setId: s.id } });
    return NextResponse.json({ inMySets: false });
  } catch (error) {
    logError('Error removing from my sets', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
