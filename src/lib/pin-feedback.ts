// A contributor's view of the moderator's decision on their own pin, and
// whether a rejected pin can be sent back for review.
//
// The moderator's note lives on the pin (Pin.moderationNotes, the latest
// decision only). Public responses never include it (src/lib/pin-response.ts);
// this gives it to one person besides staff: the pin's own contributor, and
// only while it is about their submission:
//   - REJECTED: why it was rejected
//   - PENDING after a rejection (resubmitted): the earlier feedback, so
//     they can check their changes against it while they wait
// Never for approved or merged pins, never anyone else's, and never who the
// moderator was.
//
// Resubmitting (POST /api/pins/[id]/resubmit) moves REJECTED -> PENDING,
// for the contributor or staff, if the pin isn't merged. The note stays, so
// the moderator sees what was asked for; the next decision replaces it.
// A contributor can resubmit a pin once RESUBMIT_COOLDOWN_HOURS have passed
// since it was rejected, so a pin can't be sent straight back again and
// again (each round costs a moderator a review). Staff aren't held to it.

import type { PinStatus } from '@prisma/client';
import { isStaff, type Viewer } from '@/lib/pin-access';

interface DecidedPin {
  createdById: string;
  status: PinStatus;
  duplicateOfId: string | null;
  moderationNotes: string | null;
  moderatedAt: Date | null;
}

export interface ContributorFeedback {
  notes: string | null; // null: rejected without a note
  decidedAt: Date | null;
  earlier: boolean; // true: about the submission before it was resubmitted
}

export function contributorFeedback(pin: DecidedPin, viewer: Viewer): ContributorFeedback | null {
  if (pin.createdById !== viewer.id || pin.duplicateOfId) return null;
  if (pin.status === 'REJECTED') {
    return { notes: pin.moderationNotes, decidedAt: pin.moderatedAt, earlier: false };
  }
  // Pending again after a decision: it was resubmitted
  if (pin.status === 'PENDING' && pin.moderatedAt) {
    return pin.moderationNotes ? { notes: pin.moderationNotes, decidedAt: pin.moderatedAt, earlier: true } : null;
  }
  return null;
}

// Who may resubmit: the contributor or staff
export function mayResubmit(pin: Pick<DecidedPin, 'createdById'>, viewer: Viewer): boolean {
  return isStaff(viewer) || pin.createdById === viewer.id;
}

export const RESUBMIT_COOLDOWN_HOURS = 24;

// When a contributor may resubmit this rejected pin, or null if they may now.
// Counted from the rejection (moderatedAt); a pin rejected without a
// recorded decision time has no wait. Staff never wait.
export function resubmitAvailableAt(
  pin: Pick<DecidedPin, 'moderatedAt'>,
  viewer: Viewer,
  now: Date = new Date()
): Date | null {
  if (isStaff(viewer) || !pin.moderatedAt) return null;
  const at = new Date(pin.moderatedAt.getTime() + RESUBMIT_COOLDOWN_HOURS * 60 * 60 * 1000);
  return at > now ? at : null;
}

// Why this pin can't be resubmitted now, or null if it can
export function resubmitBlocked(pin: Pick<DecidedPin, 'status' | 'duplicateOfId'>): string | null {
  if (pin.duplicateOfId) return 'This pin was merged into another pin, so it can no longer be resubmitted';
  if (pin.status === 'PENDING') return 'This pin is already waiting for review';
  if (pin.status === 'APPROVED') return 'This pin is already approved';
  if (pin.status !== 'REJECTED') return 'Only a rejected pin can be resubmitted';
  return null;
}
