import { z } from 'zod';

// Photo fingerprints ("embeddings"): 512 numbers from the CLIP vision model,
// computed in the browser (src/lib/clip.ts) and stored with pgvector.
// Fingerprints are only comparable when made by the same model and
// preprocessing, so each one records FINGERPRINT_MODEL and searches only
// compare fingerprints with the same tag.

export const FINGERPRINT_MODEL = 'Xenova/clip-vit-base-patch32@q8';
export const FINGERPRINT_DIM = 512;

// Each catalog photo also gets a fingerprint of its centre (this fraction of
// its width and height). Catalog photos often show a printed card with other
// pins' names or neighbouring pins at the edges, and the model reacts
// strongly to text; the centre one leaves most of that out. Matching takes
// a pin's best fingerprint, so the extra one only ever helps. Measured on
// 2026-12-20: 6 duplicate letter pins went from rank 2-40 to rank 1-3, and
// 79 hand-checked tracker pins from 50 to 65 found in the top 3.
export const CENTRE_FRACTION = 0.8;

export const embeddingSchema = z
  .array(z.number().finite())
  .length(FINGERPRINT_DIM, `A fingerprint has exactly ${FINGERPRINT_DIM} numbers`);

// Scale to unit length so cosine distance is consistent; rejects all-zero input
export function normalize(v: number[]): number[] | null {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  if (!Number.isFinite(n) || n === 0) return null;
  return v.map((x) => x / n);
}

// pgvector text form, passed as a query parameter and cast with ::vector
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(',')}]`;
}
