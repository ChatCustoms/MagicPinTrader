// Which moderation decisions a pin can take, from which status.
//
// The normal decisions (APPROVE, REJECT) only apply to a pin that is still
// waiting: PENDING and not merged into another pin. Two staff actions move
// a pin that was already decided, each from exactly one status:
//   RESTORE   - rejected -> approved ("Restore" on the Rejected tab)
//   TAKE_DOWN - approved -> rejected ("Reject" in the reports queue)
// Nothing else changes a decided pin here, and a merged duplicate is never
// moderated (it's kept only as a record of the merge).
//
// The route applies a decision with a conditional update on the expected
// status, so two moderators acting at once can't both change the pin.

import type { PinStatus } from '@prisma/client';

export const PIN_DECISIONS = ['APPROVE', 'REJECT', 'RESTORE', 'TAKE_DOWN'] as const;
export type PinDecision = (typeof PIN_DECISIONS)[number];

export const PIN_TRANSITIONS: Record<PinDecision, { from: PinStatus; to: PinStatus }> = {
  APPROVE: { from: 'PENDING', to: 'APPROVED' },
  REJECT: { from: 'PENDING', to: 'REJECTED' },
  RESTORE: { from: 'REJECTED', to: 'APPROVED' },
  TAKE_DOWN: { from: 'APPROVED', to: 'REJECTED' },
};

// Why a decision can't be applied to a pin in this state, or null if it can
export function decisionBlocked(
  decision: PinDecision,
  pin: { status: PinStatus; duplicateOfId: string | null },
): string | null {
  if (pin.duplicateOfId) return 'This pin was merged into another pin, so it can no longer be moderated';
  const { from } = PIN_TRANSITIONS[decision];
  if (pin.status === from) return null;
  if (pin.status === 'APPROVED') return 'This pin is already approved';
  if (pin.status === 'REJECTED') return 'This pin is already rejected';
  return 'This pin is not in a state this decision applies to';
}
