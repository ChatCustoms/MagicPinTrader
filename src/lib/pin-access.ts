// Who may see and change catalog pins. The catalog is shared; a user's own
// copy of a pin is a CollectionItem, which only its owner can ever see.
//
// - Approved pins: visible to every signed-in user; only staff edit them
//   (others use Report -> "wrong info").
// - Pending or rejected pins: visible to their submitter and staff; the
//   submitter may edit them until they are approved.
// - Pins merged into another (duplicateOfId set): hidden from non-staff.

type Role = 'USER' | 'MODERATOR' | 'ADMIN';

export interface Viewer {
  id: string;
  role: Role;
}

interface CatalogPin {
  status: string;
  createdById: string;
  duplicateOfId?: string | null;
}

export function isStaff(viewer: Viewer): boolean {
  return viewer.role === 'MODERATOR' || viewer.role === 'ADMIN';
}

export function canSeePin(pin: CatalogPin, viewer: Viewer): boolean {
  if (isStaff(viewer)) return true;
  if (pin.duplicateOfId) return false;
  return pin.status === 'APPROVED' || pin.createdById === viewer.id;
}

export function canEditPin(pin: CatalogPin, viewer: Viewer): boolean {
  if (pin.duplicateOfId) return false; // a merged pin is only a record: edit the pin kept
  if (isStaff(viewer)) return true;
  return pin.createdById === viewer.id && pin.status !== 'APPROVED';
}

// Prisma `where` for the pins a viewer may see in lists and searches
// Pins merged into another are left out for everyone, staff included: they
// are kept only as a record, and their page forwards to the kept pin.
export function visiblePinsWhere(viewer: Viewer) {
  if (isStaff(viewer)) return { duplicateOfId: null };
  return {
    duplicateOfId: null,
    OR: [{ status: 'APPROVED' as const }, { createdById: viewer.id }],
  };
}
