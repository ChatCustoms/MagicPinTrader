// Creating a character, franchise or tag: shared catalog labels everyone
// sees, so staff only (no screen in the app offers this to collectors).
// Names are trimmed and at most 100 characters; a name that already exists
// (ignoring case) returns the existing entry instead of a near-duplicate.
import { NextResponse, type NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { createLabelSchema } from '@/lib/validations';

export type LabelKind = 'character' | 'franchise' | 'tag';

type Label = { id: string; name: string; createdAt: Date };

// If several existing entries match ignoring case (e.g. "Stitch" and
// "stitch" from before this rule), always the oldest one
function findByName(kind: LabelKind, name: string): Promise<Label | null> {
  const where = { name: { equals: name, mode: 'insensitive' as const } };
  const orderBy = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
  if (kind === 'character') return prisma.character.findFirst({ where, orderBy });
  if (kind === 'franchise') return prisma.franchise.findFirst({ where, orderBy });
  return prisma.tag.findFirst({ where, orderBy });
}

function create(kind: LabelKind, name: string): Promise<Label> {
  if (kind === 'character') return prisma.character.create({ data: { name } });
  if (kind === 'franchise') return prisma.franchise.create({ data: { name } });
  return prisma.tag.create({ data: { name } });
}

export async function createLabel(req: NextRequest, kind: LabelKind) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Only moderators can add catalog labels' }, { status: 403 });
    }

    // 120 new labels an hour per moderator
    const limited = await rateLimit('create-label-user', session.user.id, 120, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const validated = createLabelSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: validated.error.issues[0]?.message ?? 'Validation failed' },
        { status: 400 }
      );
    }
    const { name } = validated.data;

    const existing = await findByName(kind, name);
    if (existing) return NextResponse.json(existing);

    try {
      return NextResponse.json(await create(kind, name), { status: 201 });
    } catch (error) {
      // Created by someone else a moment ago: return theirs
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await findByName(kind, name);
        if (raced) return NextResponse.json(raced);
      }
      throw error;
    }
  } catch (error) {
    logError(`Error creating ${kind}`, error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
