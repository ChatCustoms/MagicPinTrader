import { z } from 'zod';

// Photo fingerprints ("embeddings"): 512 numbers from the CLIP vision model,
// computed in the browser (src/lib/clip.ts) and stored with pgvector.
// Fingerprints are only comparable when made by the same model and
// preprocessing, so each one records FINGERPRINT_MODEL and searches only
// compare fingerprints with the same tag.

export const FINGERPRINT_MODEL = 'Xenova/clip-vit-base-patch32@q8';
export const FINGERPRINT_DIM = 512;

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
