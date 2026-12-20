/**
 * DELETE /api/corrections/[id]  withdraw my own suggestion while it waits
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;
    // Only the suggester's own, and only while it waits
    const { count } = await prisma.setCorrection.deleteMany({ where: { id, createdById: session.user.id, status: 'PENDING' } });
    if (count === 0) return NextResponse.json({ error: 'Suggestion not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    logError('Error withdrawing a set fix', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
