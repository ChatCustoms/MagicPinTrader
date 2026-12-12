// Shared shape of a trade listing as other users see it:
// { ...listing, pin, user } with the pin and the lister's name, never the
// lister's collection details (quantity, notes, price paid...).

export const listingInclude = {
  collectionItem: {
    select: {
      pin: {
        include: {
          photos: { take: 1, orderBy: { createdAt: 'asc' as const } },
          franchise: true,
          sets: { include: { set: true } },
          characters: { include: { character: true } },
        },
      },
      user: { select: { id: true, name: true } },
    },
  },
};

export function presentListing<T extends { collectionItem: { pin: unknown; user: unknown } }>(listing: T) {
  const { collectionItem, ...rest } = listing;
  return { ...rest, pin: collectionItem.pin, user: collectionItem.user };
}
