// The HTTP side of pin-lock.ts, for route handlers: a PinConflict (404, or
// 409 with the pin kept when the pin was merged) or a lock wait that timed
// out / deadlock Postgres broke (409, try again). Null for any other error.
import { NextResponse } from 'next/server';
import { PinConflict, TRY_AGAIN, isLockConflict } from '@/lib/pin-lock';

export function lockErrorResponse(error: unknown) {
  if (error instanceof PinConflict) {
    return NextResponse.json({ error: error.message, ...(error.keptPinId && { keptPinId: error.keptPinId }) }, { status: error.status });
  }
  if (isLockConflict(error)) return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
  return null;
}
