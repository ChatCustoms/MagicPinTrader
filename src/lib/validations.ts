import { z } from 'zod';
import { SET_CATEGORY_KEYS } from './set-categories';

// User schemas
export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100, 'Keep your name under 100 characters'),
  email: z.string().trim().toLowerCase().max(254).email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200, 'Keep the password under 200 characters'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

// Pin schemas
//
// Defaults live only in the create schemas. zod 4 applies a field's default
// even inside .partial(), so an edit schema built from a schema with defaults
// would quietly reset fields the edit didn't send (e.g. quantity back to 1).
//
// Lengths are capped well above real catalog values, so oversized text is
// refused with a 400 instead of being stored. Text is trimmed.
const MAX_ID = 100;
const id = z.string().min(1).max(MAX_ID);
const text = (max: number, label: string) => z.string().trim().max(max, `Keep the ${label} under ${max} characters`);
// A list of ids, each kept once
const idList = (max: number, label: string) =>
  z.array(id).max(max, `At most ${max} ${label}`).transform((ids) => [...new Set(ids)]);
const pinFields = z.object({
  title: text(200, 'title').min(1, 'Title is required'),
  description: text(5000, 'description').optional(),
  releaseDate: z.string().datetime().optional().nullable(),
  releaseYear: z.number().int().min(1900).max(new Date().getFullYear() + 1).optional().nullable(),
  manufacturer: text(200, 'manufacturer').optional().nullable(),
  backstampText: text(1000, 'backstamp text').optional().nullable(),
  isLimitedEdition: z.boolean().optional(),
  editionSize: z.number().int().positive().max(1_000_000).optional().nullable(),
  finish: text(200, 'finish').optional().nullable(),
  colorway: text(200, 'colorway').optional().nullable(),
  dimensions: text(200, 'dimensions').optional().nullable(),
  weight: z.number().positive().max(100_000).optional().nullable(),
  priceOriginal: z.number().positive().max(1_000_000).optional().nullable(),
  upcSku: text(100, 'UPC/SKU').optional().nullable(),

  // Relations (IDs); unknown ones are refused in the route (pin-relations.ts)
  franchiseId: id.optional().nullable(),
  setIds: idList(50, 'sets').optional(),
  characterIds: idList(50, 'characters').optional(),
  tagIds: idList(50, 'tags').optional(),
});

export const createPinSchema = pinFields.extend({
  isLimitedEdition: z.boolean().default(false),

  // The submitter's own copy, created with the pin (defaults to one owned copy)
  item: z.lazy(() => collectionItemInputSchema).optional(),
  // Submit the pin to the catalog only: no copy is added to the submitter's
  // collection or wishlist (then `item` must not be given)
  catalogOnly: z.boolean().optional(),
  // Set after the user reviewed the similar pins and says this one is different
  confirmNotDuplicate: z.boolean().optional(),

  // Photos
  // Must be this user's Cloudinary uploads; checked in the route (isOwnCloudinaryUrl)
  photoUrls: z.array(z.string().max(500)).max(5, 'A pin can have at most 5 photos').optional(),
});

export const updatePinSchema = pinFields.partial();

// A user's copy (or wish) of a catalog pin
const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
const itemFields = z.object({
  quantity: z.number().int().min(1).max(999),
  condition: z.enum(['NEW', 'EXCELLENT', 'GOOD', 'FAIR', 'POOR']).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  // Must be the owner's own Cloudinary upload; checked in the route
  photoUrl: z.string().max(500).optional().nullable(),
  source: z.string().max(200).optional().nullable(),
  location: z.string().max(200).optional().nullable(),
  acquiredAt: isoDate.optional().nullable(),
  pricePaid: z.number().min(0).max(1_000_000).optional().nullable(),
});

export const collectionItemInputSchema = itemFields.extend({
  kind: z.enum(['OWNED', 'WISHLIST']).default('OWNED'),
  quantity: itemFields.shape.quantity.default(1),
});

export const addToCollectionSchema = collectionItemInputSchema.extend({
  pinId: z.string().min(1),
});

export const bulkAddToCollectionSchema = z.object({
  kind: z.enum(['OWNED', 'WISHLIST']),
  pinIds: z.array(z.string().min(1).max(100)).min(1).max(100),
});

// Changing a kind (owned <-> wishlist) is done by removing and re-adding
export const updateCollectionItemSchema = itemFields.partial();

// Lookup schemas
// A set submitted from the set form: the whole definition at once. Pins are
// in the order given; the cover must be one of them.
export const MAX_SET_PINS = 300;
export const setSubmissionSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the set a name').max(120),
    year: z.number().int().min(1955).max(new Date().getFullYear() + 1),
    notes: z.string().trim().max(2000).optional().nullable(),
    category: z.enum(SET_CATEGORY_KEYS).optional().nullable(),
    coverPinId: z.string().min(1).max(100).optional().nullable(),
    pinIds: z.array(z.string().min(1).max(100)).min(1, 'Add at least one pin').max(MAX_SET_PINS),
  })
  .refine((s) => new Set(s.pinIds).size === s.pinIds.length, { message: 'A pin is listed twice', path: ['pinIds'] })
  .refine((s) => !s.coverPinId || s.pinIds.includes(s.coverPinId), { message: 'The cover must be one of the set\'s pins', path: ['coverPinId'] });

// A character, franchise or tag name (staff only; see src/lib/lookup-create.ts)
export const createLabelSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100, 'Keep the name under 100 characters'),
});

// Trade listing schemas
export const createTradeListingSchema = z.object({
  collectionItemId: z.string().min(1), // one of the caller's OWNED items
  note: z.string().max(1000).optional().nullable(),
});

export const updateTradeListingSchema = z.object({
  status: z.enum(['LISTED', 'PENDING', 'TRADED']),
  note: z.string().max(1000).optional().nullable(),
});

// CSV import schema (row validation)
export const csvPinRowSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  releaseYear: z.union([z.string(), z.number()]).transform(val => {
    const num = typeof val === 'string' ? parseInt(val, 10) : val;
    return isNaN(num) ? null : num;
  }).optional(),
  isLimitedEdition: z.union([z.string(), z.boolean()]).transform(val => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true' || val === '1';
  }).optional(),
  editionSize: z.union([z.string(), z.number()]).transform(val => {
    const num = typeof val === 'string' ? parseInt(val, 10) : val;
    return isNaN(num) ? null : num;
  }).optional(),
  manufacturer: z.string().optional(),
  backstampText: z.string().optional(),
  priceOriginal: z.union([z.string(), z.number()]).transform(val => {
    const num = typeof val === 'string' ? parseFloat(val) : val;
    return isNaN(num) ? null : num;
  }).optional(),
  finish: z.string().optional(),
  colorway: z.string().optional(),
  dimensions: z.string().optional(),
  weight: z.union([z.string(), z.number()]).transform(val => {
    const num = typeof val === 'string' ? parseFloat(val) : val;
    return isNaN(num) ? null : num;
  }).optional(),
  upcSku: z.string().optional(),

  // Acquisition
  source: z.string().optional(),
  acquiredAt: z.string().optional(),
  pricePaid: z.union([z.string(), z.number()]).transform(val => {
    const num = typeof val === 'string' ? parseFloat(val) : val;
    return isNaN(num) ? null : num;
  }).optional(),

  // Comma-separated values
  franchise: z.string().optional(),
  sets: z.string().optional(), // comma-separated
  tags: z.string().optional(), // comma-separated
  characters: z.string().optional(), // comma-separated
  photoUrl: z.string().max(500).optional(), // checked in the route (isOwnCloudinaryUrl)
});

// Query parameter schemas
export const pinFilterSchema = z.object({
  search: z.string().max(100).optional(),
  releaseYear: z.number().int().optional(),
  isLimitedEdition: z.boolean().optional(),
  manufacturer: z.string().max(200).optional(),
  mine: z.enum(['owned', 'wishlist', 'notOwned']).optional(),
  franchiseId: id.optional(),
  setId: id.optional(),
  characterId: id.optional(),
  tagId: id.optional(),
  minEditionSize: z.number().int().optional(),
  maxEditionSize: z.number().int().optional(),
  page: z.number().int().positive().max(100_000).default(1),
  limit: z.number().int().positive().max(100).default(20),
  sortBy: z.enum(['createdAt', 'releaseYear', 'title', 'editionSize']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreatePinInput = z.infer<typeof createPinSchema>;
export type UpdatePinInput = z.infer<typeof updatePinSchema>;
export type CreateLabelInput = z.infer<typeof createLabelSchema>;
export type CreateTradeListingInput = z.infer<typeof createTradeListingSchema>;
export type UpdateTradeListingInput = z.infer<typeof updateTradeListingSchema>;
export type CsvPinRowInput = z.infer<typeof csvPinRowSchema>;
export type PinFilterInput = z.infer<typeof pinFilterSchema>;

// Staff decisions on a set. A request for changes needs a note saying what
// to change; the other notes are optional.
export const SET_MODERATION_ACTIONS = ['APPROVE', 'REJECT', 'NEEDS_REVISION', 'ARCHIVE', 'RESTORE'] as const;
export const setModerationSchema = z
  .object({
    action: z.enum(SET_MODERATION_ACTIONS),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((d) => d.action !== 'NEEDS_REVISION' || (d.notes?.length ?? 0) > 0, {
    message: 'Say what needs to change',
    path: ['notes'],
  });

// A suggested fix to a published set: the set form's fields plus why
export const correctionMessageSchema = z.object({
  message: z.string().trim().min(10, 'Say what is wrong and how you know (at least 10 characters)').max(2000),
});
export const correctionReviewSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT']),
  notes: z.string().trim().max(2000).optional(),
});
