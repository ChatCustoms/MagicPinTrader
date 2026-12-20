import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { bulkAddToCollectionSchema } from '@/lib/validations';
import { visiblePinsWhere } from '@/lib/pin-access';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';
import { logError } from '@/lib/log';

// POST /api/collection/bulk - Add many catalog pins to my collection or wishlist
//
// OWNED: a pin that was on my wishlist comes off it, as with "I got it!".
// WISHLIST: pins I already own are left alone.
// Pins already there are never changed. Returns { added, already, owned,
// unavailable }: how many pins ended up in each group.
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const validated = bulkAddToCollectionSchema.safeParse(await req.json().catch(() => null));
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const { kind } = validated.data;
    const requested = [...new Set(validated.data.pinIds)];

    const result = await prisma.$transaction(async (tx) => {
      const visible = await tx.pin.findMany({
        where: { AND: [visiblePinsWhere(session.user), { id: { in: requested } }] },
        select: { id: true },
      });
      let pinIds = visible.map((p) => p.id);

      let owned = 0;
      if (kind === 'WISHLIST') {
        const mine = await tx.collectionItem.findMany({
          where: { userId, kind: 'OWNED', pinId: { in: pinIds } },
          select: { pinId: true },
        });
        const have = new Set(mine.map((i) => i.pinId));
        owned = have.size;
        pinIds = pinIds.filter((id) => !have.has(id));
      }

      const { count: added } = await tx.collectionItem.createMany({
        data: pinIds.map((pinId) => ({ userId, pinId, kind })),
        skipDuplicates: true, // one OWNED and one WISHLIST item per pin
      });

      let photos: (string | null)[] = [];
      if (kind === 'OWNED') {
        const wishes = { userId, kind: 'WISHLIST' as const, pinId: { in: pinIds } };
        photos = (await tx.collectionItem.findMany({ where: wishes, select: { photoUrl: true } })).map((w) => w.photoUrl);
        await tx.collectionItem.deleteMany({ where: wishes });
      }

      return {
        photos,
        counts: { added, already: pinIds.length - added, owned, unavailable: requested.length - visible.length },
      };
    });

    if (result.photos.some(Boolean)) deleteFilesLater(result.photos);
    return NextResponse.json(result.counts);
  } catch (error) {
    logError('Error adding pins to collection in bulk', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
