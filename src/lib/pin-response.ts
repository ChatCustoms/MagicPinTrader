// What a catalog pin looks like in API responses.
//
// Pin rows carry staff-only fields: the moderator's note, who moderated it
// and when, and who submitted it (createdById, and the createdBy /
// moderatedBy relations). Those are for staff, who see them in the
// moderation queue (/api/pins/moderate). Everyone else gets the catalog
// fields below and nothing more.
//
// This is an allowlist: a column added to Pin later stays out of
// non-staff responses until it is added here on purpose.

import { isStaff, type Viewer } from '@/lib/pin-access';

// Catalog fields any viewer of the pin may see
const PIN_FIELDS = [
  'id', 'title', 'description', 'releaseDate', 'releaseYear', 'manufacturer', 'backstampText',
  'isLimitedEdition', 'editionSize', 'finish', 'colorway', 'dimensions', 'weight', 'priceOriginal',
  'upcSku', 'status', 'duplicateOfId', 'franchiseId', 'createdAt', 'updatedAt',
  // relations, when the query loaded them (sets are already limited to the
  // viewer's visible sets and public set fields by pinSetsFor)
  'photos', 'franchise', 'sets', 'characters', 'tags',
] as const;

// A photo's fields any viewer may see (not who uploaded it)
const PHOTO_FIELDS = ['id', 'url', 'alt', 'pinId', 'createdAt'] as const;

type PinField = (typeof PIN_FIELDS)[number];
type PhotoField = (typeof PHOTO_FIELDS)[number];

type PublicPhoto<P> = P extends object ? Pick<P, Extract<keyof P, PhotoField>> : P;
type WithPublicPhotos<T> = T extends { photos: (infer P)[] }
  ? Omit<T, 'photos'> & { photos: PublicPhoto<P>[] }
  : T;
export type PublicPin<T> = WithPublicPhotos<Pick<T, Extract<keyof T, PinField>>>;

function pick(source: object, fields: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (f in source) out[f] = (source as Record<string, unknown>)[f];
  return out;
}

// The pin as a non-staff viewer may see it
export function publicPin<T extends object>(pin: T): PublicPin<T> {
  const out = pick(pin, PIN_FIELDS);
  if (Array.isArray(out.photos)) out.photos = out.photos.map((p: object) => pick(p, PHOTO_FIELDS));
  return out as PublicPin<T>;
}

// Staff get the whole record; everyone else (signed out included) the
// public fields only
export function pinFor<T extends object>(pin: T, viewer: Viewer | null | undefined): PublicPin<T> {
  return viewer && isStaff(viewer) ? (pin as unknown as PublicPin<T>) : publicPin(pin);
}
