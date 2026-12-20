import { z } from 'zod';

// User schemas
export const registerSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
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
const pinFields = z.object({
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional(),
  releaseDate: z.string().datetime().optional().nullable(),
  releaseYear: z.number().int().min(1900).max(new Date().getFullYear() + 1).optional().nullable(),
  manufacturer: z.string().optional().nullable(),
  backstampText: z.string().optional().nullable(),
  isLimitedEdition: z.boolean().optional(),
  editionSize: z.number().int().positive().optional().nullable(),
  finish: z.string().optional().nullable(),
  colorway: z.string().optional().nullable(),
  dimensions: z.string().optional().nullable(),
  weight: z.number().positive().optional().nullable(),
  priceOriginal: z.number().positive().optional().nullable(),
  upcSku: z.string().optional().nullable(),

  // Relations (IDs)
  franchiseId: z.string().optional().nullable(),

  // Arrays of IDs or names (for creation)
  setIds: z.array(z.string()).optional(),
  characterIds: z.array(z.string()).optional(),
  tagIds: z.array(z.string()).optional(),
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
export const createSetSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  year: z.number().int().min(1900).max(new Date().getFullYear() + 1).optional().nullable(),
  notes: z.string().optional().nullable(),
});

export const createCharacterSchema = z.object({
  name: z.string().min(1, 'Name is required'),
});

export const createFranchiseSchema = z.object({
  name: z.string().min(1, 'Name is required'),
});

export const createTagSchema = z.object({
  name: z.string().min(1, 'Name is required'),
});

// Trade listing schemas
export const createTradeListingSchema = z.object({
  collectionItemId: z.string().min(1), // one of the caller's OWNED items
  note: z.string().max(1000).optional().nullable(),
});

export const updateTradeListingSchema = z.object({
  status: z.enum(['LISTED', 'PENDING', 'TRADED']),
  note: z.string().optional().nullable(),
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
  search: z.string().optional(),
  releaseYear: z.number().int().optional(),
  isLimitedEdition: z.boolean().optional(),
  manufacturer: z.string().optional(),
  mine: z.enum(['owned', 'wishlist', 'notOwned']).optional(),
  franchiseId: z.string().optional(),
  setId: z.string().optional(),
  characterId: z.string().optional(),
  tagId: z.string().optional(),
  minEditionSize: z.number().int().optional(),
  maxEditionSize: z.number().int().optional(),
  page: z.number().int().positive().default(1),
  limit: z.number().int().positive().max(100).default(20),
  sortBy: z.enum(['createdAt', 'releaseYear', 'title', 'editionSize']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreatePinInput = z.infer<typeof createPinSchema>;
export type UpdatePinInput = z.infer<typeof updatePinSchema>;
export type CreateSetInput = z.infer<typeof createSetSchema>;
export type CreateCharacterInput = z.infer<typeof createCharacterSchema>;
export type CreateFranchiseInput = z.infer<typeof createFranchiseSchema>;
export type CreateTagInput = z.infer<typeof createTagSchema>;
export type CreateTradeListingInput = z.infer<typeof createTradeListingSchema>;
export type UpdateTradeListingInput = z.infer<typeof updateTradeListingSchema>;
export type CsvPinRowInput = z.infer<typeof csvPinRowSchema>;
export type PinFilterInput = z.infer<typeof pinFilterSchema>;
