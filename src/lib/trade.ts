// Shared shape of a trade listing as other users see it:
// { ...listing, pin, user } with the pin and the lister as a trader (name,
// month joined, completed trades: see trader.ts), never the
// lister's collection details (quantity, notes, price paid...), and only the
// pin's public catalog fields (never its moderation details or submitter).
// The same for every viewer, staff included: listings aren't a staff tool.

import { pinSetsFor } from '@/lib/set-access';
import { publicPin } from '@/lib/pin-response';
import { presentTrader, traderSelect, type TraderRow } from '@/lib/trader';

export const listingInclude = {
  collectionItem: {
    select: {
      pin: {
        include: {
          photos: { take: 1, orderBy: { createdAt: 'asc' as const } },
          franchise: true,
          sets: pinSetsFor(null), // published sets only
          characters: { include: { character: true } },
        },
      },
      user: { select: traderSelect },
    },
  },
};

export function presentListing<T extends { collectionItem: { pin: unknown; user: TraderRow } }>(listing: T) {
  const { collectionItem, ...rest } = listing;
  return { ...rest, pin: publicPin(collectionItem.pin as object), user: presentTrader(collectionItem.user) };
}
