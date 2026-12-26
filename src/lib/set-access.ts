// Who may see sets. A set is one shared definition; each user's progress is
// worked out from their own collection items, never stored on the set.
//
// - Approved sets: visible to everyone.
// - Pending, needs-revision and rejected sets: visible to their contributor
//   and staff only.
// - Archived sets (taken down by staff): kept as a record, listed for no one;
//   staff can still open one (to decide whether to restore it).

import type { Prisma } from '@prisma/client';
import { isStaff, type Viewer } from '@/lib/pin-access';

interface CatalogSet {
  status: string;
  createdById: string | null;
}

export function canSeeSet(set: CatalogSet, viewer: Viewer): boolean {
  if (set.status === 'APPROVED') return true;
  if (set.status === 'ARCHIVED') return isStaff(viewer);
  return isStaff(viewer) || set.createdById === viewer.id;
}

// Contributors may change their submission until it is approved (a change
// to one that needs revision sends it back for review); staff may change any
// set that isn't archived.
export function canEditSet(set: CatalogSet, viewer: Viewer): boolean {
  if (set.status === 'ARCHIVED') return false;
  if (isStaff(viewer)) return true;
  return set.createdById === viewer.id && (set.status === 'PENDING' || set.status === 'NEEDS_REVISION');
}

// Putting pins into a set changes the set, so non-staff may do it only in a
// set they may edit: their own pending or needs-revision set. A published
// set changes through a correction (/api/sets/[id]/corrections). Staff may
// add pins to any set they can see. Taking a pin out is not covered here.
export function canAddPinsToSet(set: CatalogSet, viewer: Viewer): boolean {
  return isStaff(viewer) || canEditSet(set, viewer);
}

// Why canAddPinsToSet said no, for the person asking
export function addPinsRefusal(set: CatalogSet): string {
  return set.status === 'APPROVED'
    ? 'This set is published, so only moderators can add pins to it. Open the set and suggest a change instead.'
    : 'This set can no longer be changed.';
}

// Moderation details are for the contributor and staff only
export function canSeeModeration(set: CatalogSet, viewer: Viewer): boolean {
  return isStaff(viewer) || (set.createdById !== null && set.createdById === viewer.id);
}

// A set row as the viewer may see it: the moderation details and the
// contributor's account id only for the contributor and staff (others see
// the contributor's display name where a route adds it)
const SET_MODERATION_FIELDS = ['moderationNotes', 'moderatedById', 'moderatedAt', 'createdById'] as const;
type SetModerationField = (typeof SET_MODERATION_FIELDS)[number];
type ShownSet<T> = Omit<T, SetModerationField> & Partial<Pick<T, Extract<keyof T, SetModerationField>>>;
export function setFor<T extends CatalogSet & Record<SetModerationField, unknown>>(set: T, viewer: Viewer): ShownSet<T> {
  if (canSeeModeration(set, viewer)) return set;
  const shown = { ...set } as Record<string, unknown>;
  for (const f of SET_MODERATION_FIELDS) delete shown[f];
  return shown as ShownSet<T>;
}

// Prisma `where` for the sets a viewer may see in lists
export function visibleSetsWhere(viewer: Viewer): Prisma.SetWhereInput {
  if (isStaff(viewer)) return { status: { not: 'ARCHIVED' } };
  return {
    OR: [
      { status: 'APPROVED' },
      { createdById: viewer.id, status: { in: ['PENDING', 'NEEDS_REVISION', 'REJECTED'] } },
    ],
  };
}

// The sets to list with a pin: only those this viewer may see (signed out:
// approved only), and only their public fields, never contributor or
// moderation details. Use as `sets: pinSetsFor(viewer)` in a pin query.
export function pinSetsFor(viewer: Viewer | null) {
  return {
    where: { set: viewer ? visibleSetsWhere(viewer) : { status: 'APPROVED' as const } },
    orderBy: { set: { name: 'asc' as const } },
    select: { set: { select: { id: true, name: true, year: true } } },
  } satisfies Prisma.Pin$setsArgs;
}
