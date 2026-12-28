// Suggested fixes to published sets (SetCorrection).
//
// A suggestion stores the set as it was (`base`) and as suggested
// (`proposed`). Accepting applies only the fields the suggester changed, on
// top of the set as it is now, so edits made in between survive unless the
// suggestion changes the same field.

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { SetSubmissionError } from '@/lib/set-submission';
import { changedFields, sameField, type SetSnapshot, type SnapshotField } from '@/lib/set-history';

export function asSnapshot(json: Prisma.JsonValue): SetSnapshot {
  const o = (json ?? {}) as Record<string, unknown>;
  return {
    name: String(o.name ?? ''),
    year: typeof o.year === 'number' ? o.year : null,
    category: (o.category as SetSnapshot['category']) ?? null,
    notes: typeof o.notes === 'string' ? o.notes : null,
    coverPinId: typeof o.coverPinId === 'string' ? o.coverPinId : null,
    pinIds: Array.isArray(o.pinIds) ? o.pinIds.map(String) : [],
  };
}

// The set as accepting the suggestion would leave it, and the fields where
// the set has changed since the suggestion in a way the suggestion overrides
export function mergeCorrection(base: SetSnapshot, proposed: SetSnapshot, current: SetSnapshot) {
  const suggested = changedFields(base, proposed);
  const result: SetSnapshot = { ...current, pinIds: [...current.pinIds] };
  for (const f of suggested) (result as unknown as Record<SnapshotField, unknown>)[f] = proposed[f];
  if (result.coverPinId && !result.pinIds.includes(result.coverPinId)) result.coverPinId = null;
  const overridden = suggested.filter((f) => !sameField(f, base, current) && !sameField(f, proposed, current));
  return { result, suggested, overridden };
}

// Pins in a published set must be public: approved and not merged away
export async function checkPublicPins(pinIds: string[], db: Prisma.TransactionClient | typeof prisma = prisma) {
  const ok = await db.pin.count({ where: { id: { in: pinIds }, status: 'APPROVED', duplicateOfId: null } });
  if (ok !== pinIds.length) {
    throw new SetSubmissionError('A published set can only hold approved catalog pins. Remove pins that are still waiting for review.');
  }
}
