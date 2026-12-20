// Merging a duplicate catalog pin into the pin to keep (staff only).
//
// In one transaction:
//   - everyone's collection items move to the kept pin. Where a user has
//     the same kind on both, the two are combined (quantities added, notes
//     joined, empty details filled in) and trade listings follow. Owning
//     beats wishing: an owned copy replaces a wishlist entry, and a
//     wishlist entry is dropped where the user owns the kept pin.
//   - the duplicate's photos and fingerprints move to the kept pin (more
//     angles help photo matching)
//   - set / character / tag links the kept pin lacks are copied over
//   - trade offers that include the duplicate now include the kept pin
//   - pins merged into the duplicate earlier now point at the kept pin
//   - open reports on the duplicate are resolved
//   - the duplicate's moderator note is added to the kept pin's, labelled
//   - the duplicate gets duplicateOfId, which hides it from non-staff
// There is no undo: combined items can't be split again automatically.

import { prisma } from '@/lib/prisma';
import type { CollectionItem, Prisma } from '@prisma/client';

export class MergeError extends Error {}

const MAX_QUANTITY = 999;

function joinNotes(a: string | null, b: string | null) {
  if (a && b) return a === b ? a : `${a}\n\n${b}`;
  return a || b || null;
}

// Fold `from` into `into` (same user, same kind), then delete `from`
async function combine(tx: Prisma.TransactionClient, into: CollectionItem, from: CollectionItem) {
  await tx.collectionItem.update({
    where: { id: into.id },
    data: {
      quantity: Math.min(MAX_QUANTITY, into.quantity + from.quantity),
      notes: joinNotes(into.notes, from.notes),
      condition: into.condition ?? from.condition,
      photoUrl: into.photoUrl ?? from.photoUrl,
      source: into.source ?? from.source,
      location: into.location ?? from.location,
      acquiredAt: into.acquiredAt ?? from.acquiredAt,
      pricePaid: into.pricePaid ?? from.pricePaid,
    },
  });
  await tx.tradeListing.updateMany({ where: { collectionItemId: from.id }, data: { collectionItemId: into.id } });
  await tx.collectionItem.delete({ where: { id: from.id } });
}

export async function mergePins(duplicateId: string, keepId: string, staffId: string) {
  if (duplicateId === keepId) throw new MergeError('A pin cannot be merged into itself');

  return prisma.$transaction(async (tx) => {
    const [dup, keep] = await Promise.all([
      tx.pin.findUnique({ where: { id: duplicateId }, select: { id: true, title: true, duplicateOfId: true, moderationNotes: true } }),
      tx.pin.findUnique({ where: { id: keepId }, select: { id: true, title: true, duplicateOfId: true, moderationNotes: true } }),
    ]);
    if (!dup) throw new MergeError('Pin not found');
    if (!keep) throw new MergeError('The pin to keep was not found');
    if (dup.duplicateOfId) throw new MergeError('This pin has already been merged');
    if (keep.duplicateOfId) throw new MergeError('The pin to keep has itself been merged into another pin');

    // Collection items
    const moving = await tx.collectionItem.findMany({ where: { pinId: dup.id } });
    let combined = 0;
    for (const item of moving) {
      const existing = await tx.collectionItem.findMany({ where: { pinId: keep.id, userId: item.userId } });
      const sameKind = existing.find((e) => e.kind === item.kind);
      const owned = existing.find((e) => e.kind === 'OWNED');
      const wished = existing.find((e) => e.kind === 'WISHLIST');

      if (sameKind) {
        await combine(tx, sameKind, item);
        combined++;
      } else if (item.kind === 'WISHLIST' && owned) {
        // Already owns the kept pin: the wish is fulfilled
        await tx.tradeListing.updateMany({ where: { collectionItemId: item.id }, data: { collectionItemId: owned.id } });
        await tx.collectionItem.delete({ where: { id: item.id } });
        combined++;
      } else {
        if (item.kind === 'OWNED' && wished) {
          await tx.collectionItem.delete({ where: { id: wished.id } });
        }
        await tx.collectionItem.update({ where: { id: item.id }, data: { pinId: keep.id } });
      }
    }

    // Photos and fingerprints
    const photos = await tx.photo.updateMany({ where: { pinId: dup.id }, data: { pinId: keep.id } });
    await tx.pinFingerprint.updateMany({ where: { pinId: dup.id }, data: { pinId: keep.id } });

    // Set / character / tag links
    const [sets, characters, tags] = await Promise.all([
      tx.pinOnSet.findMany({ where: { pinId: dup.id }, select: { setId: true, position: true } }),
      tx.pinOnCharacter.findMany({ where: { pinId: dup.id }, select: { characterId: true } }),
      tx.pinOnTag.findMany({ where: { pinId: dup.id }, select: { tagId: true } }),
    ]);
    if (sets.length) await tx.pinOnSet.createMany({ data: sets.map((s) => ({ pinId: keep.id, setId: s.setId, position: s.position })), skipDuplicates: true });
    if (characters.length) await tx.pinOnCharacter.createMany({ data: characters.map((c) => ({ pinId: keep.id, characterId: c.characterId })), skipDuplicates: true });
    if (tags.length) await tx.pinOnTag.createMany({ data: tags.map((t) => ({ pinId: keep.id, tagId: t.tagId })), skipDuplicates: true });

    // Trade offers that include the duplicate now include the kept pin (an
    // offer that already has the kept pin on that side just loses the copy)
    const offerItems = await tx.tradeOfferItem.findMany({ where: { pinId: dup.id }, select: { id: true, offerId: true, side: true } });
    for (const oi of offerItems) {
      const clash = await tx.tradeOfferItem.findUnique({
        where: { offerId_side_pinId: { offerId: oi.offerId, side: oi.side, pinId: keep.id } },
        select: { id: true },
      });
      if (clash) await tx.tradeOfferItem.delete({ where: { id: oi.id } });
      else await tx.tradeOfferItem.update({ where: { id: oi.id }, data: { pinId: keep.id } });
    }

    // No chains: earlier merges into the duplicate now point at the kept pin
    await tx.pin.updateMany({ where: { duplicateOfId: dup.id }, data: { duplicateOfId: keep.id } });

    await tx.report.updateMany({
      where: { pinId: dup.id, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedById: staffId, resolvedAt: new Date() },
    });

    // Keep the staff history: the duplicate's moderator note, labelled
    if (dup.moderationNotes?.trim()) {
      const carried = `From merged pin “${dup.title}”: ${dup.moderationNotes.trim()}`;
      await tx.pin.update({
        where: { id: keep.id },
        data: { moderationNotes: keep.moderationNotes?.trim() ? `${keep.moderationNotes.trim()}\n\n${carried}` : carried },
      });
    }

    await tx.pin.update({ where: { id: dup.id }, data: { duplicateOfId: keep.id } });

    return { keep: { id: keep.id, title: keep.title }, movedItems: moving.length, combined, movedPhotos: photos.count };
  }, { timeout: 20_000 }); // one query per moved item: allow for busy pins
}
