// How proposal values are stored. A value is kept as { v: value } so that
// "no value" (null) is stored like any other value in the required JSON
// columns.

import type { Prisma, ResearchProposalStatus } from '@prisma/client';
import type { FieldValue } from '@/lib/research/fields';

export function wrap(value: FieldValue): Prisma.InputJsonObject {
  return { v: value };
}

export function unwrap(json: Prisma.JsonValue): FieldValue {
  if (json && typeof json === 'object' && !Array.isArray(json) && 'v' in json) {
    const v = (json as { v: unknown }).v;
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  }
  return null;
}

// Proposals an admin can still act on
export const OPEN_STATUSES: ResearchProposalStatus[] = ['PENDING', 'DEFERRED', 'NEEDS_RESEARCH'];
