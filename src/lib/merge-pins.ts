// Merging a duplicate catalog pin into the pin to keep (staff only).
//
// In one transaction:
//   - everyone's collection items move to the kept pin. Where a user has
//     the same kind on both, the two are combined (quantities added, notes
//     joined, empty details filled in) and trade listings follow. Owning
//     beats wishing: an owned copy replaces a wishlist entry, and a
//     wishlist entry is dropped where the user owns the kept pin.
//     Nothing is silently lost: a detail of the duplicate's copy that
//     differs from the kept copy's (condition, source, place, date, price,
//     photo), and a dropped wishlist entry's notes and details, are added to
//     the remaining copy's notes, labelled. A merge that would give anyone
//     more than MAX_QUANTITY copies is refused and changes nothing.
//   - the duplicate's photos and fingerprints move to the kept pin (more
//     angles help photo matching)
//   - set / character / tag links the kept pin lacks are copied over, and
//     sets using the duplicate as their cover use the kept pin instead
//   - trade offers that include the duplicate now include the kept pin. An
//     open offer that already has the kept pin on the same side blocks the
//     merge; a finished one just loses the copy (noted on the kept pin).
//   - the duplicate's UPC/SKU moves to the kept pin if it has none;
//     otherwise it stays on the duplicate and is noted on the kept pin
//   - pins merged into the duplicate earlier now point at the kept pin
//   - open reports on the duplicate are resolved
//   - the duplicate's moderator note is added to the kept pin's, labelled
//   - the duplicate gets duplicateOfId, which hides it from non-staff
// There is no undo: combined items can't be split again automatically.
//
// Which merges are allowed (the duplicate's status down, the kept pin's
// across) keeps everyone able to reach what they could reach before:
//
//                         APPROVED   PENDING                REJECTED / PENDING_DELETION
//   APPROVED              yes        no                     no
//   PENDING               yes [1]    same submitter only [2] no
//   REJECTED/PEND._DEL.   yes [1]    no                     no
//
//   [1] its photos become public on the kept pin: needs confirmPhotosPublic
//       (only asked when it has photos)
//   [2] and only if nobody else has it in their collection or in an offer
//
// Concurrency: the pins (with any pins merged into the duplicate), then their
// collection items, then the affected sets, then the staff member's user row
// are locked in the order in pin-lock.ts, and everything is checked again
// under the locks before anything is written.

import type { CollectionItem, TradeOfferStatus } from '@prisma/client';
import {
  TRY_AGAIN, PinConflict, isLockConflict, lockItemsOfPins, lockPins, lockSets, lockUsers,
  lockedTransaction, retryTransaction, type LockedPin, type Tx,
} from '@/lib/pin-lock';

export class MergeError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
    readonly code?: 'CONFIRM_PHOTOS' // the merge needs confirmPhotosPublic
  ) {
    super(message);
  }
}

// Something the merge depends on changed between reading and locking: the
// whole merge runs again once in a new transaction
class RetryMerge extends Error {}

const MAX_QUANTITY = 999;
const OPEN_OFFER: TradeOfferStatus[] = ['PENDING', 'ACCEPTED'];

export interface MergeOptions {
  confirmPhotosPublic?: boolean; // staff confirmed a non-approved pin's photos may become public
}

function joinNotes(a: string | null, b: string | null) {
  if (a && b) return a === b ? a : `${a}\n\n${b}`;
  return a || b || null;
}

const DETAILS = [
  ['condition', 'condition'],
  ['source', 'source'],
  ['location', 'location'],
  ['acquiredAt', 'acquired'],
  ['pricePaid', 'paid'],
  ['photoUrl', 'photo'],
] as const;

type DetailValue = CollectionItem[(typeof DETAILS)[number][0]];

function formatDetail(field: (typeof DETAILS)[number][0], value: NonNullable<DetailValue>) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (field === 'condition') return String(value).toLowerCase();
  return String(value);
}

const sameValue = (a: NonNullable<DetailValue>, b: NonNullable<DetailValue>) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

// The details of `from` that combining it into `into` would otherwise drop:
// those both have, with different values (`into` keeps its own)
function droppedDetails(into: CollectionItem, from: CollectionItem, dupTitle: string) {
  const parts: string[] = [];
  for (const [field, label] of DETAILS) {
    const kept = into[field];
    const other = from[field];
    if (kept == null || other == null || sameValue(kept, other)) continue;
    parts.push(`${label} ${formatDetail(field, other)}`);
  }
  return parts.length ? `From merged pin “${dupTitle}”: ${parts.join('; ')}` : null;
}

// A wishlist entry about to be dropped (owning beats wishing), as a note
function wishlistNote(wish: CollectionItem, dupTitle: string) {
  const parts: string[] = [];
  if (wish.notes?.trim()) parts.push(wish.notes.trim());
  for (const [field, label] of DETAILS) {
    const value = wish[field];
    if (value != null) parts.push(`${label} ${formatDetail(field, value)}`);
  }
  return parts.length ? `From your wishlist entry (removed when “${dupTitle}” was merged): ${parts.join('; ')}` : null;
}

// Fold `from` into `into` (same user, same kind), then delete `from`
async function combine(tx: Tx, into: CollectionItem, from: CollectionItem, dupTitle: string) {
  await tx.collectionItem.update({
    where: { id: into.id },
    data: {
      quantity: into.quantity + from.quantity, // checked against MAX_QUANTITY before any write
      notes: joinNotes(joinNotes(into.notes, from.notes), droppedDetails(into, from, dupTitle)),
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

// The status matrix above. Throws when the merge isn't allowed.
function checkAllowed(
  dup: LockedPin & { title: string },
  keep: LockedPin & { title: string },
  found: { photos: number; othersItems: number; offerItems: number },
  opts: MergeOptions
) {
  if (keep.status === 'APPROVED') {
    if (dup.status !== 'APPROVED' && found.photos > 0 && !opts.confirmPhotosPublic) {
      throw new MergeError(
        `“${dup.title}” isn't approved, so its ${found.photos === 1 ? 'photo is' : `${found.photos} photos are`} not public yet. ` +
          `Merging shows ${found.photos === 1 ? 'it' : 'them'} on “${keep.title}”. Confirm to continue.`,
        409,
        'CONFIRM_PHOTOS'
      );
    }
    return;
  }
  if (keep.status === 'PENDING') {
    if (dup.status !== 'PENDING') {
      throw new MergeError('A pin can only be merged into a pin waiting for review if both are waiting for review. Approve the pin to keep first.', 409);
    }
    if (dup.createdById !== keep.createdById) {
      throw new MergeError('Both pins are waiting for review but were submitted by different people. Approve the pin to keep first.', 409);
    }
    if (found.othersItems > 0 || found.offerItems > 0) {
      throw new MergeError('Other collectors have this pin, or it is in a trade offer. Approve the pin to keep first.', 409);
    }
    return;
  }
  throw new MergeError('The pin to keep was rejected. Merge into an approved pin instead.', 409);
}

export async function mergePins(duplicateId: string, keepId: string, staffId: string, opts: MergeOptions = {}) {
  if (duplicateId === keepId) throw new MergeError('A pin cannot be merged into itself');
  try {
    return await retryTransaction(
      2,
      (e) => e instanceof RetryMerge,
      () => lockedTransaction((tx) => mergeLocked(tx, duplicateId, keepId, staffId, opts), { timeout: 20_000 }) // one query per moved item
    );
  } catch (error) {
    if (error instanceof RetryMerge || isLockConflict(error)) throw new MergeError(TRY_AGAIN, 409);
    if (error instanceof PinConflict) throw new MergeError(error.message, error.status);
    throw error;
  }
}

async function mergeLocked(tx: Tx, duplicateId: string, keepId: string, staffId: string, opts: MergeOptions) {
  // ---- Level 1: the two pins and any pins merged into the duplicate ----
  const chainBefore = (await tx.pin.findMany({ where: { duplicateOfId: duplicateId }, select: { id: true } })).map((p) => p.id);
  const locked = await lockPins(tx, [duplicateId, keepId, ...chainBefore], 'update');
  const lockedDup = locked.find((p) => p.id === duplicateId);
  const lockedKeep = locked.find((p) => p.id === keepId);
  if (!lockedDup) throw new MergeError('Pin not found', 404);
  if (!lockedKeep) throw new MergeError('The pin to keep was not found', 404);
  if (lockedDup.duplicateOfId) throw new MergeError('This pin has already been merged', 409);
  if (lockedKeep.duplicateOfId) throw new MergeError('The pin to keep has itself been merged into another pin', 409);

  // A merge into the duplicate that landed before our lock: start again
  const chain = (await tx.pin.findMany({ where: { duplicateOfId: duplicateId }, select: { id: true } })).map((p) => p.id);
  if (chain.some((id) => !locked.some((p) => p.id === id))) throw new RetryMerge();

  const details = await tx.pin.findMany({
    where: { id: { in: [duplicateId, keepId] } },
    select: { id: true, title: true, moderationNotes: true, upcSku: true },
  });
  const dupInfo = details.find((p) => p.id === duplicateId)!;
  const keepInfo = details.find((p) => p.id === keepId)!;
  const dup = { ...lockedDup, title: dupInfo.title };
  const keep = { ...lockedKeep, title: keepInfo.title };

  // ---- Level 2: everyone's items on either pin ----
  await lockItemsOfPins(tx, [dup.id, keep.id]);
  const items = await tx.collectionItem.findMany({ where: { pinId: { in: [dup.id, keep.id] } }, orderBy: { id: 'asc' } });
  const moving = items.filter((i) => i.pinId === dup.id);
  const keptItems = items.filter((i) => i.pinId === keep.id);

  const [photoCount, offerItems] = await Promise.all([
    tx.photo.count({ where: { pinId: dup.id } }),
    tx.tradeOfferItem.findMany({
      where: { pinId: dup.id },
      select: { id: true, offerId: true, side: true, offer: { select: { status: true } } },
    }),
  ]);
  checkAllowed(dup, keep, {
    photos: photoCount,
    othersItems: moving.filter((i) => i.userId !== dup.createdById).length,
    offerItems: offerItems.length,
  }, opts);

  // ---- Level 3: sets linked to the duplicate or using it as their cover ----
  const setsToLock = async () => {
    const [links, covers] = await Promise.all([
      tx.pinOnSet.findMany({ where: { pinId: dup.id }, select: { setId: true } }),
      tx.set.findMany({ where: { coverPinId: dup.id }, select: { id: true } }),
    ]);
    return [...links.map((l) => l.setId), ...covers.map((s) => s.id)];
  };
  const lockedSets = await lockSets(tx, await setsToLock(), 'no key update');
  if ((await setsToLock()).some((id) => !lockedSets.includes(id))) throw new RetryMerge();

  // ---- Level 4: the staff member (recorded on resolved reports) ----
  if ((await lockUsers(tx, [staffId], 'key share')).length === 0) {
    throw new MergeError('Your account no longer exists', 403);
  }

  // ---- Every refusal before the first write ----
  const overLimit = new Set(
    moving
      .filter((m) => keptItems.some((k) => k.userId === m.userId && k.kind === m.kind && k.quantity + m.quantity > MAX_QUANTITY))
      .map((m) => m.userId)
  );
  if (overLimit.size > 0) {
    throw new MergeError(
      `Merging would give ${overLimit.size === 1 ? 'a collector' : `${overLimit.size} collectors`} more than ${MAX_QUANTITY} copies of this pin, so nothing was merged.`,
      409
    );
  }

  const keepSides = new Set(
    (await tx.tradeOfferItem.findMany({
      where: { pinId: keep.id, offerId: { in: offerItems.map((o) => o.offerId) } },
      select: { offerId: true, side: true },
    })).map((o) => `${o.offerId}:${o.side}`)
  );
  const clashes = offerItems.filter((o) => keepSides.has(`${o.offerId}:${o.side}`));
  const openClashes = clashes.filter((o) => OPEN_OFFER.includes(o.offer.status));
  if (openClashes.length > 0) {
    throw new MergeError(
      `${openClashes.length === 1 ? 'An open trade offer includes' : `${openClashes.length} open trade offers include`} both pins on the same side. ` +
        'Merge once the offer is finished.',
      409
    );
  }

  // ---- Writes ----
  let combined = 0;
  for (const item of moving) {
    const existing = await tx.collectionItem.findMany({ where: { pinId: keep.id, userId: item.userId } });
    const sameKind = existing.find((e) => e.kind === item.kind);
    const owned = existing.find((e) => e.kind === 'OWNED');
    const wished = existing.find((e) => e.kind === 'WISHLIST');

    if (sameKind) {
      await combine(tx, sameKind, item, dup.title);
      combined++;
    } else if (item.kind === 'WISHLIST' && owned) {
      // Already owns the kept pin: the wish is fulfilled (its notes are kept)
      await tx.tradeListing.updateMany({ where: { collectionItemId: item.id }, data: { collectionItemId: owned.id } });
      await tx.collectionItem.delete({ where: { id: item.id } });
      const note = wishlistNote(item, dup.title);
      if (note) await tx.collectionItem.update({ where: { id: owned.id }, data: { notes: joinNotes(owned.notes, note) } });
      combined++;
    } else {
      let notes = item.notes;
      if (item.kind === 'OWNED' && wished) {
        await tx.collectionItem.delete({ where: { id: wished.id } });
        notes = joinNotes(notes, wishlistNote(wished, dup.title));
      }
      await tx.collectionItem.update({ where: { id: item.id }, data: { pinId: keep.id, notes } });
    }
  }

  // Photos and fingerprints
  const photos = await tx.photo.updateMany({ where: { pinId: dup.id }, data: { pinId: keep.id } });
  await tx.pinFingerprint.updateMany({ where: { pinId: dup.id }, data: { pinId: keep.id } });

  // Set / character / tag links, and set covers
  const [sets, characters, tags] = await Promise.all([
    tx.pinOnSet.findMany({ where: { pinId: dup.id }, select: { setId: true, position: true } }),
    tx.pinOnCharacter.findMany({ where: { pinId: dup.id }, select: { characterId: true } }),
    tx.pinOnTag.findMany({ where: { pinId: dup.id }, select: { tagId: true } }),
  ]);
  if (sets.length) await tx.pinOnSet.createMany({ data: sets.map((s) => ({ pinId: keep.id, setId: s.setId, position: s.position })), skipDuplicates: true });
  if (characters.length) await tx.pinOnCharacter.createMany({ data: characters.map((c) => ({ pinId: keep.id, characterId: c.characterId })), skipDuplicates: true });
  if (tags.length) await tx.pinOnTag.createMany({ data: tags.map((t) => ({ pinId: keep.id, tagId: t.tagId })), skipDuplicates: true });
  await tx.set.updateMany({ where: { coverPinId: dup.id }, data: { coverPinId: keep.id } });

  // Trade offers that include the duplicate now include the kept pin. A
  // finished offer that already has the kept pin on that side loses the copy.
  for (const oi of offerItems) {
    if (keepSides.has(`${oi.offerId}:${oi.side}`)) await tx.tradeOfferItem.delete({ where: { id: oi.id } });
    else await tx.tradeOfferItem.update({ where: { id: oi.id }, data: { pinId: keep.id } });
  }

  // No chains: earlier merges into the duplicate now point at the kept pin
  await tx.pin.updateMany({ where: { duplicateOfId: dup.id }, data: { duplicateOfId: keep.id } });

  await tx.report.updateMany({
    where: { pinId: dup.id, status: 'OPEN' },
    data: { status: 'RESOLVED', resolvedById: staffId, resolvedAt: new Date() },
  });

  // Keep the staff history on the kept pin, labelled: the duplicate's
  // moderator note, a UPC that can't move, offers that lost a copy
  const moveUpc = Boolean(dupInfo.upcSku && !keepInfo.upcSku);
  const carried = [
    dupInfo.moderationNotes?.trim() ? `From merged pin “${dup.title}”: ${dupInfo.moderationNotes.trim()}` : null,
    dupInfo.upcSku && !moveUpc ? `UPC/SKU of merged pin “${dup.title}”: ${dupInfo.upcSku}` : null,
    clashes.length ? `Merged pin “${dup.title}” was also in finished trade offer${clashes.length === 1 ? '' : 's'} ${clashes.map((c) => c.offerId).join(', ')}` : null,
  ].filter((n): n is string => n !== null);
  if (moveUpc) {
    // Unique: free it on the duplicate before giving it to the kept pin
    await tx.pin.update({ where: { id: dup.id }, data: { upcSku: null } });
  }
  if (moveUpc || carried.length) {
    await tx.pin.update({
      where: { id: keep.id },
      data: {
        ...(moveUpc && { upcSku: dupInfo.upcSku }),
        ...(carried.length && { moderationNotes: carried.reduce((all, n) => joinNotes(all, n), keepInfo.moderationNotes?.trim() || null) }),
      },
    });
  }

  const { count } = await tx.pin.updateMany({ where: { id: dup.id, duplicateOfId: null }, data: { duplicateOfId: keep.id } });
  if (count !== 1) throw new RetryMerge(); // can't happen while the pin is locked

  return { keep: { id: keep.id, title: keep.title }, movedItems: moving.length, combined, movedPhotos: photos.count };
}
