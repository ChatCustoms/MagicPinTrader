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
import type { Prisma, TradeOfferSide } from '@prisma/client';
import { prisma } from '@/lib/prisma';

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

  return prisma.$transaction(async (tx) => {
    const to = await tx.user.findUnique({ where: { id: input.toUserId }, select: { id: true } });
    if (!to) throw new OfferError('That trader was not found', 404);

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
      await tx.tradeOffer.update({ where: { id: counterOf.id }, data: { status: 'COUNTERED', respondedAt: new Date() } });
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
  });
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

    const copy = await tx.collectionItem.findUnique({
      where: { userId_pinId_kind: { userId: giver, pinId: item.pinId, kind: 'OWNED' } },
      select: { id: true, quantity: true, photoUrl: true },
    });
    if (!copy || copy.quantity < 1) {
      throw new OfferError(`"${item.pin.title}" is no longer in the giver's collection, so the trade can't be completed. Cancel the offer or make a new one.`, 409);
    }
    if (copy.quantity > 1) {
      await tx.collectionItem.update({ where: { id: copy.id }, data: { quantity: copy.quantity - 1 } });
      // The listing was for this copy: mark it traded (they can list again)
      await tx.tradeListing.updateMany({ where: { collectionItemId: copy.id, status: { in: ['LISTED', 'PENDING'] } }, data: { status: 'TRADED' } });
    } else {
      removedPhotos.push(copy.photoUrl);
      await tx.collectionItem.delete({ where: { id: copy.id } }); // its listings go with it
    }

    const theirs = await tx.collectionItem.findUnique({
      where: { userId_pinId_kind: { userId: receiver, pinId: item.pinId, kind: 'OWNED' } },
      select: { id: true, quantity: true },
    });
    if (theirs) {
      await tx.collectionItem.update({ where: { id: theirs.id }, data: { quantity: Math.min(MAX_QUANTITY, theirs.quantity + 1) } });
    } else {
      await tx.collectionItem.create({
        data: { userId: receiver, pinId: item.pinId, kind: 'OWNED', quantity: 1, source: 'Trade', acquiredAt: now },
      });
    }
    // A wish fulfilled
    await tx.collectionItem.deleteMany({ where: { userId: receiver, pinId: item.pinId, kind: 'WISHLIST' } });
  }
  return removedPhotos;
}

export async function actOnOffer(me: string, offerId: string, action: OfferAction) {
  return prisma.$transaction(
    async (tx) => {
      const offer = await tx.tradeOffer.findUnique({
        where: { id: offerId },
        select: {
          id: true,
          fromUserId: true,
          toUserId: true,
          status: true,
          fromConfirmedAt: true,
          toConfirmedAt: true,
          items: { select: { side: true, pinId: true, pin: { select: { title: true } } } },
        },
      });
      if (!offer || (offer.fromUserId !== me && offer.toUserId !== me)) throw new OfferError('Offer not found', 404);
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
        await tx.tradeOffer.update({ where: { id: offer.id }, data: { status: 'ACCEPTED', respondedAt: now } });
      } else if (action === 'DECLINE') {
        if (isSender || offer.status !== 'PENDING') throw new OfferError('This offer can no longer be declined');
        await tx.tradeOffer.update({ where: { id: offer.id }, data: { status: 'DECLINED', respondedAt: now } });
      } else if (action === 'CANCEL') {
        const ok = (offer.status === 'PENDING' && isSender) || offer.status === 'ACCEPTED';
        if (!ok) throw new OfferError('This offer can no longer be cancelled');
        await tx.tradeOffer.update({ where: { id: offer.id }, data: { status: 'CANCELLED' } });
      } else {
        // CONFIRM: "the swap really happened"
        if (offer.status !== 'ACCEPTED') throw new OfferError('Only an accepted offer can be marked as traded');
        const fromConfirmedAt = isSender ? offer.fromConfirmedAt ?? now : offer.fromConfirmedAt;
        const toConfirmedAt = isSender ? offer.toConfirmedAt : offer.toConfirmedAt ?? now;
        if (fromConfirmedAt && toConfirmedAt) {
          removedPhotos = await completeTrade(tx, offer);
          await tx.tradeOffer.update({
            where: { id: offer.id },
            data: { fromConfirmedAt, toConfirmedAt, status: 'COMPLETED', completedAt: now },
          });
        } else {
          await tx.tradeOffer.update({ where: { id: offer.id }, data: { fromConfirmedAt, toConfirmedAt } });
        }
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
  fromUser: { select: { id: true, name: true } },
  toUser: { select: { id: true, name: true } },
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
  return offers;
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
  return offer;
}

export async function addMessage(me: string, offerId: string, body: string) {
  const offer = await prisma.tradeOffer.findUnique({ where: { id: offerId }, select: { fromUserId: true, toUserId: true, status: true } });
  if (!offer || (offer.fromUserId !== me && offer.toUserId !== me)) throw new OfferError('Offer not found', 404);
  if (offer.status === 'DECLINED' || offer.status === 'CANCELLED') throw new OfferError('This offer is closed');
  const [message] = await prisma.$transaction([
    prisma.tradeMessage.create({ data: { offerId, senderId: me, body }, select: { id: true } }),
    prisma.tradeOffer.update({ where: { id: offerId }, data: { updatedAt: new Date() } }),
  ]);
  return message;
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
