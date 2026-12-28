// Trade offers between two users. Server-only; every function takes the
// acting user's id and checks they are one of the two people involved.
//
// Life of an offer:
//   PENDING   -> the recipient accepts (ACCEPTED), declines (DECLINED) or
//                counters (COUNTERED: a new offer goes back the other way);
//                the sender can cancel (CANCELLED)
//   ACCEPTED  -> either person can cancel; each confirms "Traded" once the
//                swap really happened. When both have confirmed it becomes
//                COMPLETED and both collections are updated in one step.
//
// Privacy: an offer shows only pin titles/photos and the two names. The pins
// a user may ask for are the other person's trade listings (or, in a
// counter-offer, the pins that person offered). No collection details
// (quantity, notes, price paid) and no emails are ever shown.

import { z } from 'zod';
import type { Prisma, TradeOfferSide, TradeOfferStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { RetryAttach, TRY_AGAIN, isLockConflict, lockPins, lockUsers, lockedTransaction, retryTransaction } from '@/lib/pin-lock';
import { presentTrader, traderSelect, type TraderRow } from '@/lib/trader';

export class OfferError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const MAX_PINS_PER_SIDE = 5;
export const MAX_OPEN_OFFERS_TO_ONE_PERSON = 3;
const MAX_QUANTITY = 999;
const catalogPin = { status: 'APPROVED' as const, duplicateOfId: null };

const pinIds = z.array(z.string().min(1).max(100)).max(MAX_PINS_PER_SIDE).transform((ids) => [...new Set(ids)]);

export const createOfferSchema = z
  .object({
    toUserId: z.string().min(1).max(100),
    getPinIds: pinIds.refine((ids) => ids.length > 0, 'Pick at least one of their pins'),
    givePinIds: pinIds,
    message: z.string().trim().max(1000).optional(),
    counterOfId: z.string().min(1).max(100).optional(),
  })
  .refine((o) => o.givePinIds.length > 0 || !!o.message, {
    message: 'Offer at least one of your pins, or add a message asking what they would like',
  });
export type CreateOfferInput = z.infer<typeof createOfferSchema>;

export const offerActionSchema = z.object({
  action: z.enum(['ACCEPT', 'DECLINE', 'CANCEL', 'CONFIRM']),
});
export type OfferAction = z.infer<typeof offerActionSchema>['action'];

export const messageSchema = z.object({ body: z.string().trim().min(1, 'Write a message').max(1000) });

type Tx = Prisma.TransactionClient;

// Concurrency: two actions can arrive at once (both traders, two tabs, a
// cancel racing a confirmation). Every write below is conditional on the
// state it was checked against, and quantities change with atomic
// increments/decrements, so the later action finds the row changed and
// fails cleanly (409, transaction rolled back) instead of acting on a stale
// read. See tests/trade-offers.test.ts ("two actions at the same moment").
const changedMeanwhile = () => new OfferError('This offer changed a moment ago. Reload to see where it stands.', 409);

// Moves the offer to a new status only if it still has the status the
// action was checked against
async function moveOffer(tx: Tx, id: string, from: TradeOfferStatus, data: Prisma.TradeOfferUpdateManyMutationInput) {
  const { count } = await tx.tradeOffer.updateMany({ where: { id, status: from }, data });
  if (count !== 1) throw changedMeanwhile();
}

// Who hands over a pin on this side of the offer
function giverOf(offer: { fromUserId: string; toUserId: string }, side: TradeOfferSide) {
  return side === 'GIVE' ? offer.fromUserId : offer.toUserId;
}

async function ownedPinIds(tx: Tx, userId: string, pins: string[]) {
  const items = await tx.collectionItem.findMany({
    where: { userId, kind: 'OWNED', pinId: { in: pins }, quantity: { gte: 1 }, pin: catalogPin },
    select: { pinId: true },
  });
  return new Set(items.map((i) => i.pinId));
}

// Trade listings show PENDING while the pin is part of an accepted offer
// and go back to LISTED when it no longer is.
async function syncListingStatuses(tx: Tx, userId: string, pins: string[]) {
  if (pins.length === 0) return;
  const listings = await tx.tradeListing.findMany({
    where: { status: { in: ['LISTED', 'PENDING'] }, collectionItem: { userId, kind: 'OWNED', pinId: { in: pins } } },
    select: { id: true, status: true, collectionItem: { select: { pinId: true } } },
  });
  for (const l of listings) {
    const pinId = l.collectionItem.pinId;
    const inAccepted = await tx.tradeOffer.count({
      where: {
        status: 'ACCEPTED',
        OR: [
          { fromUserId: userId, items: { some: { pinId, side: 'GIVE' } } },
          { toUserId: userId, items: { some: { pinId, side: 'GET' } } },
        ],
      },
    });
    const want = inAccepted > 0 ? 'PENDING' : 'LISTED';
    if (l.status !== want) await tx.tradeListing.update({ where: { id: l.id }, data: { status: want } });
  }
}

export async function createOffer(me: string, input: CreateOfferInput) {
  if (input.toUserId === me) throw new OfferError("You can't make an offer to yourself");

  // Lock order (src/lib/pin-lock.ts): the pins on both sides first, shared,
  // so a moderator can't merge or remove one while the offer is being made;
  // then both traders (key share, so neither account can be deleted until
  // the offer is saved), before the offer being countered is changed. A
  // deletion takes the user first and the offers after; taking the user only
  // at the insert, after changing the countered offer, could deadlock with it.
  return lockedTransaction(async (tx) => {
    const pins = await lockPins(tx, [...input.givePinIds, ...input.getPinIds], 'share');
    if (pins.some((p) => p.duplicateOfId !== null)) {
      throw new OfferError('One of these pins was just merged into another pin. Reload and try again.', 409);
    }

    const users = await lockUsers(tx, [me, input.toUserId], 'key share');
    if (!users.includes(me)) throw new OfferError('Your account no longer exists', 401);
    if (!users.includes(input.toUserId)) throw new OfferError('That trader was not found', 404);
    const to = { id: input.toUserId };

    const open = await tx.tradeOffer.count({ where: { fromUserId: me, toUserId: to.id, status: 'PENDING' } });
    if (open >= MAX_OPEN_OFFERS_TO_ONE_PERSON) {
      throw new OfferError(`You already have ${open} offers waiting with this trader. Wait for an answer first.`);
    }

    // Pins you may ask for: their active trade listings ...
    const listed = await tx.tradeListing.findMany({
      where: { status: 'LISTED', collectionItem: { userId: to.id, kind: 'OWNED', pinId: { in: input.getPinIds }, pin: catalogPin } },
      select: { collectionItem: { select: { pinId: true } } },
    });
    const allowedGet = new Set(listed.map((l) => l.collectionItem.pinId));

    // ... and, when answering their offer, the pins they offered you
    let counterOf: { id: string } | null = null;
    if (input.counterOfId) {
      const original = await tx.tradeOffer.findUnique({
        where: { id: input.counterOfId },
        select: { id: true, fromUserId: true, toUserId: true, status: true, items: { select: { side: true, pinId: true } } },
      });
      if (!original || original.toUserId !== me || original.fromUserId !== to.id) {
        throw new OfferError('Offer not found', 404);
      }
      if (original.status !== 'PENDING') throw new OfferError('That offer is no longer waiting for an answer');
      original.items.filter((i) => i.side === 'GIVE').forEach((i) => allowedGet.add(i.pinId));
      counterOf = original;
    }

    const notAllowed = input.getPinIds.filter((id) => !allowedGet.has(id));
    if (notAllowed.length > 0) throw new OfferError('Some of the pins you asked for are no longer offered for trade');
    // ... and they must still own them
    const theyOwn = await ownedPinIds(tx, to.id, input.getPinIds);
    if (input.getPinIds.some((id) => !theyOwn.has(id))) {
      throw new OfferError('Some of the pins you asked for are no longer in their collection');
    }

    const iOwn = await ownedPinIds(tx, me, input.givePinIds);
    if (input.givePinIds.some((id) => !iOwn.has(id))) {
      throw new OfferError('You can only offer pins you own');
    }

    if (counterOf) {
      await moveOffer(tx, counterOf.id, 'PENDING', { status: 'COUNTERED', respondedAt: new Date() });
    }

    const offer = await tx.tradeOffer.create({
      data: {
        fromUserId: me,
        toUserId: to.id,
        counterOfId: counterOf?.id ?? null,
        items: {
          create: [
            ...input.givePinIds.map((pinId) => ({ side: 'GIVE' as const, pinId })),
            ...input.getPinIds.map((pinId) => ({ side: 'GET' as const, pinId })),
          ],
        },
        ...(input.message && { messages: { create: { senderId: me, body: input.message } } }),
      },
      select: { id: true },
    });
    return offer;
  }).catch((error) => {
    if (isLockConflict(error)) throw new OfferError(TRY_AGAIN, 409);
    throw error;
  });
}

// One more copy for the receiver (up to MAX_QUANTITY), created if they had
// none. Atomic: a copy arriving from another trade at the same moment is
// added to, not overwritten.
async function addCopy(tx: Tx, userId: string, pinId: string, now: Date) {
  const where = { userId, pinId, kind: 'OWNED' as const, quantity: { lt: MAX_QUANTITY } };
  const data = { quantity: { increment: 1 } };
  if ((await tx.collectionItem.updateMany({ where, data })).count === 1) return;
  const created = await tx.collectionItem.createMany({
    data: [{ userId, pinId, kind: 'OWNED', quantity: 1, source: 'Trade', acquiredAt: now }],
    skipDuplicates: true,
  });
  // Already there: either at the maximum, or created by another trade just now
  if (created.count === 0) await tx.collectionItem.updateMany({ where, data });
}

// Moves every pin in the offer from giver to receiver. Fails (and changes
// nothing) if a giver no longer owns a pin. Returns photo URLs of copies
// that were removed, for Cloudinary cleanup.
async function completeTrade(
  tx: Tx,
  offer: { id: string; fromUserId: string; toUserId: string; items: { side: TradeOfferSide; pinId: string; pin: { title: string } }[] }
) {
  const removedPhotos: (string | null)[] = [];
  const now = new Date();
  for (const item of offer.items) {
    const giver = giverOf(offer, item.side);
    const receiver = giver === offer.fromUserId ? offer.toUserId : offer.fromUserId;
    const gone = () =>
      new OfferError(`"${item.pin.title}" is no longer in the giver's collection, so the trade can't be completed. Cancel the offer or make a new one.`, 409);

    // Take one copy from the giver. Both steps check the quantity as it is
    // now (not as read earlier), so two trades completing at once can never
    // hand out more copies than exist.
    const copy = await tx.collectionItem.findUnique({
      where: { userId_pinId_kind: { userId: giver, pinId: item.pinId, kind: 'OWNED' } },
      select: { id: true, photoUrl: true },
    });
    if (!copy) throw gone();
    const spare = await tx.collectionItem.updateMany({
      where: { id: copy.id, quantity: { gte: 2 } },
      data: { quantity: { decrement: 1 } },
    });
    if (spare.count === 1) {
      // The listing was for this copy: mark it traded (they can list again)
      await tx.tradeListing.updateMany({ where: { collectionItemId: copy.id, status: { in: ['LISTED', 'PENDING'] } }, data: { status: 'TRADED' } });
    } else {
      // Their last copy: the item and its listings go
      const last = await tx.collectionItem.deleteMany({ where: { id: copy.id, quantity: 1 } });
      if (last.count !== 1) throw gone();
      removedPhotos.push(copy.photoUrl);
    }

    await addCopy(tx, receiver, item.pinId, now);
    // A wish fulfilled
    await tx.collectionItem.deleteMany({ where: { userId: receiver, pinId: item.pinId, kind: 'WISHLIST' } });
  }
  return removedPhotos;
}

// Lock order (src/lib/pin-lock.ts): the offer's pins first, shared, so none
// can be merged or removed while the offer is accepted or the copies change
// hands. A merge moves offer items to the kept pin, so the items are read
// again after the lock; if they moved meanwhile, start again once.
export async function actOnOffer(me: string, offerId: string, action: OfferAction) {
  return retryTransaction(2, (e) => e instanceof RetryAttach, (attempt) =>
    actOnOfferOnce(me, offerId, action, attempt === 2)
  ).catch((error) => {
    if (error instanceof RetryAttach || isLockConflict(error)) throw new OfferError(TRY_AGAIN, 409);
    throw error;
  });
}

async function actOnOfferOnce(me: string, offerId: string, action: OfferAction, lastTry: boolean) {
  return lockedTransaction(
    async (tx) => {
      const before = await tx.tradeOfferItem.findMany({ where: { offerId }, select: { pinId: true } });
      const locked = new Set((await lockPins(tx, before.map((i) => i.pinId), 'share')).map((p) => p.id));

      const offer = await tx.tradeOffer.findUnique({
        where: { id: offerId },
        select: {
          id: true,
          fromUserId: true,
          toUserId: true,
          status: true,
          items: { select: { side: true, pinId: true, pin: { select: { title: true, status: true, duplicateOfId: true } } } },
        },
      });
      if (!offer || (offer.fromUserId !== me && offer.toUserId !== me)) throw new OfferError('Offer not found', 404);
      if (offer.items.some((i) => !locked.has(i.pinId))) {
        if (lastTry) throw new OfferError(TRY_AGAIN, 409);
        throw new RetryAttach();
      }
      const isSender = offer.fromUserId === me;
      const now = new Date();
      const pinsOf = (userId: string) =>
        offer.items.filter((i) => giverOf(offer, i.side) === userId).map((i) => i.pinId);
      let removedPhotos: (string | null)[] = [];

      if (action === 'ACCEPT') {
        if (isSender || offer.status !== 'PENDING') throw new OfferError('This offer can no longer be accepted');
        // Both people must still own what they would hand over
        for (const userId of [offer.fromUserId, offer.toUserId]) {
          const pins = pinsOf(userId);
          const owned = await ownedPinIds(tx, userId, pins);
          const missing = offer.items.filter((i) => pins.includes(i.pinId) && !owned.has(i.pinId));
          if (missing.length > 0) {
            throw new OfferError(`"${missing[0].pin.title}" is no longer in ${userId === me ? 'your' : 'their'} collection, so this offer can't be accepted.`, 409);
          }
        }
        await moveOffer(tx, offer.id, 'PENDING', { status: 'ACCEPTED', respondedAt: now });
      } else if (action === 'DECLINE') {
        if (isSender || offer.status !== 'PENDING') throw new OfferError('This offer can no longer be declined');
        await moveOffer(tx, offer.id, 'PENDING', { status: 'DECLINED', respondedAt: now });
      } else if (action === 'CANCEL') {
        const ok = (offer.status === 'PENDING' && isSender) || offer.status === 'ACCEPTED';
        if (!ok) throw new OfferError('This offer can no longer be cancelled');
        await moveOffer(tx, offer.id, offer.status, { status: 'CANCELLED' });
      } else {
        // CONFIRM: "the swap really happened"
        if (offer.status !== 'ACCEPTED') throw new OfferError('Only an accepted offer can be marked as traded');
        // A pin taken out of the catalog after the offer was accepted (taken
        // down or merged by a moderator) can't change hands through the app
        const removed = offer.items.find((i) => i.pin.status !== 'APPROVED' || i.pin.duplicateOfId !== null);
        if (removed) {
          throw new OfferError(`"${removed.pin.title}" was removed from the catalog, so this trade can't be completed. Cancel the offer or make a new one.`, 409);
        }
        // Record only this trader's own confirmation, and only once
        const mine = isSender ? ('fromConfirmedAt' as const) : ('toConfirmedAt' as const);
        const { count } = await tx.tradeOffer.updateMany({
          where: { id: offer.id, status: 'ACCEPTED', [mine]: null },
          data: { [mine]: now },
        });
        if (count === 0) {
          // Already confirmed (sent twice, or from another tab): nothing more
          // to do. Anything else means the offer changed meanwhile.
          const current = await tx.tradeOffer.findUnique({
            where: { id: offer.id },
            select: { status: true, fromConfirmedAt: true, toConfirmedAt: true },
          });
          const already = current && (current.status === 'COMPLETED' || (current.status === 'ACCEPTED' && current[mine]));
          if (!already) throw changedMeanwhile();
          return { removedPhotos };
        }
        // Complete once both have confirmed. Only the one action that moves
        // the offer to COMPLETED moves the pins.
        const completing = await tx.tradeOffer.updateMany({
          where: { id: offer.id, status: 'ACCEPTED', fromConfirmedAt: { not: null }, toConfirmedAt: { not: null } },
          data: { status: 'COMPLETED', completedAt: now },
        });
        if (completing.count === 1) removedPhotos = await completeTrade(tx, offer);
      }

      await syncListingStatuses(tx, offer.fromUserId, pinsOf(offer.fromUserId));
      await syncListingStatuses(tx, offer.toUserId, pinsOf(offer.toUserId));
      return { removedPhotos };
    },
    { timeout: 20_000 }
  );
}

const offerSelect = {
  id: true,
  status: true,
  counterOfId: true,
  createdAt: true,
  updatedAt: true,
  respondedAt: true,
  fromConfirmedAt: true,
  toConfirmedAt: true,
  completedAt: true,
  fromUser: { select: traderSelect },
  toUser: { select: traderSelect },
  items: {
    select: {
      side: true,
      pin: { select: { id: true, title: true, photos: { take: 1, orderBy: { createdAt: 'asc' as const }, select: { url: true } } } },
    },
  },
} satisfies Prisma.TradeOfferSelect;

// The signed-in user's offers, newest activity first
export async function listOffers(me: string) {
  const offers = await prisma.tradeOffer.findMany({
    where: { OR: [{ fromUserId: me }, { toUserId: me }] },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    select: { ...offerSelect, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, senderId: true } } },
  });
  return offers.map(withTraders);
}

export async function getOffer(me: string, offerId: string) {
  const offer = await prisma.tradeOffer.findUnique({
    where: { id: offerId },
    select: {
      ...offerSelect,
      counters: { select: { id: true } },
      messages: {
        orderBy: { createdAt: 'asc' },
        take: 500,
        select: { id: true, body: true, createdAt: true, sender: { select: { id: true, name: true } } },
      },
    },
  });
  if (!offer || (offer.fromUser.id !== me && offer.toUser.id !== me)) throw new OfferError('Offer not found', 404);
  return withTraders(offer);
}

// Both sides of an offer as traders (name, month joined, completed trades)
function withTraders<T extends { fromUser: TraderRow; toUser: TraderRow }>(offer: T) {
  return { ...offer, fromUser: presentTrader(offer.fromUser), toUser: presentTrader(offer.toUser) };
}

// The sender's user row is locked (FOR KEY SHARE) before the offer is
// touched: level 4 before level 5 in pin-lock.ts. A message row points at
// both the offer and the sender, and Postgres would otherwise take those two
// locks in an order nobody controls; if the sender's account was being
// deleted at that moment (the deletion holds their user row and then deletes
// their offers), the two could deadlock. Now the message waits for the
// deletion and then finds the account gone, or the deletion waits for it.
export async function addMessage(me: string, offerId: string, body: string) {
  try {
    return await lockedTransaction(async (tx) => {
      if ((await lockUsers(tx, [me], 'key share')).length === 0) throw new OfferError('Your account no longer exists', 401);
      const offer = await tx.tradeOffer.findUnique({ where: { id: offerId }, select: { fromUserId: true, toUserId: true, status: true } });
      if (!offer || (offer.fromUserId !== me && offer.toUserId !== me)) throw new OfferError('Offer not found', 404);
      if (offer.status === 'DECLINED' || offer.status === 'CANCELLED') throw new OfferError('This offer is closed');
      const message = await tx.tradeMessage.create({ data: { offerId, senderId: me, body }, select: { id: true } });
      await tx.tradeOffer.update({ where: { id: offerId }, data: { updatedAt: new Date() } });
      return message;
    });
  } catch (error) {
    if (isLockConflict(error)) throw new OfferError(TRY_AGAIN, 409);
    throw error;
  }
}

// Number of offers waiting for this user to act (shown on the Trade tab)
export async function offersNeedingMe(me: string) {
  const [toAnswer, toConfirm] = await Promise.all([
    prisma.tradeOffer.count({ where: { toUserId: me, status: 'PENDING' } }),
    prisma.tradeOffer.count({
      where: {
        status: 'ACCEPTED',
        OR: [
          { fromUserId: me, fromConfirmedAt: null },
          { toUserId: me, toConfirmedAt: null },
        ],
      },
    }),
  ]);
  return toAnswer + toConfirm;
}
