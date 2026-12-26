// Shared shape of a trade listing as other users see it:
// { ...listing, pin, user } with the pin and the lister's name, never the
// lister's collection details (quantity, notes, price paid...), and only the
// pin's public catalog fields (never its moderation details or submitter).
// The same for every viewer, staff included: listings aren't a staff tool.

import { pinSetsFor } from '@/lib/set-access';
import { publicPin } from '@/lib/pin-response';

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
      user: { select: { id: true, name: true } },
    },
  },
};

export function presentListing<T extends { collectionItem: { pin: unknown; user: unknown } }>(listing: T) {
  const { collectionItem, ...rest } = listing;
  return { ...rest, pin: publicPin(collectionItem.pin as object), user: collectionItem.user };
}
