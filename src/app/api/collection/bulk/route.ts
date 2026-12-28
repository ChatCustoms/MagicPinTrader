import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { bulkAddToCollectionSchema } from '@/lib/validations';
import { RetryAttach, TRY_AGAIN, isLockConflict, lockPinsForCollecting, lockedTransaction, retryTransaction } from '@/lib/pin-lock';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';
import { logError } from '@/lib/log';

// POST /api/collection/bulk - Add many catalog pins to my collection or wishlist
//
// OWNED: a pin that was on my wishlist comes off it, as with "I got it!".
// WISHLIST: pins I already own are left alone.
// Pins already there are never changed. A pin merged into another while both
// were approved is added as the kept pin. Partial success: the rest is still
// added. Returns { added, already, owned, unavailable, merged, redirects }:
// how many requested pins ended up in each of the first four groups (they
// add up to the number requested), how many of them were merged pins added
// as their kept pin, and which ({ from, to }).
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

    // Read, lock every requested pin and the pins they were merged into (all
    // at once, ascending), verify; once more in a new transaction if a pin
    // was merged in between (see lockPinsForCollecting)
    const result = await retryTransaction(2, (e) => e instanceof RetryAttach, (attempt) =>
      lockedTransaction(async (tx) => {
        const resolved = await lockPinsForCollecting(tx, session.user, requested, attempt === 2);
        const redirects = [...resolved]
          .filter((entry): entry is [string, string] => entry[1] !== null && entry[1] !== entry[0])
          .map(([from, to]) => ({ from, to }));
        // One entry per requested pin that can be added (two requests can
        // land on the same kept pin: one is added, the other counts as already)
        let wanted = requested.map((id) => resolved.get(id)).filter((id): id is string => Boolean(id));
        const unavailable = requested.length - wanted.length;

        let owned = 0;
        if (kind === 'WISHLIST') {
          const mine = await tx.collectionItem.findMany({
            where: { userId, kind: 'OWNED', pinId: { in: wanted } },
            select: { pinId: true },
          });
          const have = new Set(mine.map((i) => i.pinId));
          owned = wanted.filter((id) => have.has(id)).length;
          wanted = wanted.filter((id) => !have.has(id));
        }
        const pinIds = [...new Set(wanted)];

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
          body: { added, already: wanted.length - added, owned, unavailable, merged: redirects.length, redirects },
        };
      })
    );

    if (result.photos.some(Boolean)) deleteFilesLater(result.photos);
    return NextResponse.json(result.body);
  } catch (error) {
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error adding pins to collection in bulk', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
