// Trade matches for one user (used by GET /api/trade/matches)
//
// {
//   haveWhatYouWant: listings by others (LISTED) of pins on my wishlist,
//     each with wantsFromYou: my listed pins that lister wants (only when
//     the lister has turned on "Let traders see my wishlist"). Listings
//     where both sides want something come first.
//   wantWhatYouHave: my listed pins, each with the traders who want it.
//     Only traders who turned on "Let traders see my wishlist" appear, by
//     name only.
// }
// Approved catalog pins only. My own wishlist is never shown to anyone here.

import { prisma } from '@/lib/prisma';
import { listingInclude, presentListing } from '@/lib/trade';
import { presentTrader, traderSelect } from '@/lib/trader';

const catalogPin = { status: 'APPROVED' as const, duplicateOfId: null };

export async function findTradeMatches(me: string) {
  const [myWishes, myListings] = await Promise.all([
    prisma.collectionItem.findMany({
      where: { userId: me, kind: 'WISHLIST', pin: catalogPin },
      select: { pinId: true },
    }),
    prisma.tradeListing.findMany({
      where: { status: 'LISTED', collectionItem: { userId: me, pin: catalogPin } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        collectionItem: {
          select: {
            pin: { select: { id: true, title: true, photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true } } } },
          },
        },
      },
    }),
  ]);

  const wishPinIds = [...new Set(myWishes.map((w) => w.pinId))];
  const listedPins = new Map(myListings.map((l) => [l.collectionItem.pin.id, l]));

  const [theirListings, wanters] = await Promise.all([
    wishPinIds.length === 0
      ? Promise.resolve([])
      : prisma.tradeListing.findMany({
          where: {
            status: 'LISTED',
            collectionItem: { userId: { not: me }, pinId: { in: wishPinIds }, pin: catalogPin },
          },
          orderBy: { createdAt: 'desc' },
          include: listingInclude,
        }),
    listedPins.size === 0
      ? Promise.resolve([])
      : prisma.collectionItem.findMany({
          where: {
            kind: 'WISHLIST',
            pinId: { in: [...listedPins.keys()] },
            userId: { not: me },
            user: { shareWishlist: true },
          },
          select: { pinId: true, user: { select: traderSelect } },
        }),
  ]);

  // Which of my listed pins each (sharing) trader wants
  const wantedBy = new Map<string, { id: string; title: string }[]>();
  for (const w of wanters) {
    const pin = listedPins.get(w.pinId)!.collectionItem.pin;
    wantedBy.set(w.user.id, [...(wantedBy.get(w.user.id) ?? []), { id: pin.id, title: pin.title }]);
  }

  const haveWhatYouWant = theirListings
    .map((l) => ({ ...presentListing(l), wantsFromYou: wantedBy.get(l.collectionItem.user.id) ?? [] }))
    .sort((a, b) => Number(b.wantsFromYou.length > 0) - Number(a.wantsFromYou.length > 0));

  const wantWhatYouHave = myListings
    .map((l) => ({
      listingId: l.id,
      pin: { id: l.collectionItem.pin.id, title: l.collectionItem.pin.title, photoUrl: l.collectionItem.pin.photos[0]?.url ?? null },
      wantedBy: wanters.filter((w) => w.pinId === l.collectionItem.pin.id).map((w) => presentTrader(w.user)),
    }))
    .filter((x) => x.wantedBy.length > 0);

  return { haveWhatYouWant, wantWhatYouHave };
}
