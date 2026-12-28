// Keeps the site from ever losing its last admin.
//
// Every change that can remove an admin (deleting an account, changing a
// role) first takes one transaction-scoped advisory lock, so those changes
// run one at a time, and then checks, under the lock, who is still an admin.
// Two admins deleting or demoting each other at the same moment therefore
// can't both succeed.
//
// pg_advisory_xact_lock is released when the transaction ends (commit or
// rollback), and works through a transaction-mode connection pooler; the
// session-level form would not. It conflicts with nothing but itself, and is
// level 0 of the lock order in pin-lock.ts: taken first, before any row lock.

import type { Tx } from '@/lib/pin-lock';

// Any fixed number: identifies this lock among the database's advisory locks
const ADMIN_MEMBERSHIP_LOCK = 7_302_115_001;

export class AdminGuardError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404) {
    super(message);
  }
}

export async function lockAdminMembership(tx: Tx) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${ADMIN_MEMBERSHIP_LOCK}::bigint)`;
}

// Under the lock: the acting admin still exists and is still an admin
export async function requireCurrentAdmin(tx: Tx, userId: string, forbidden: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (user?.role !== 'ADMIN') throw new AdminGuardError(forbidden, 403);
}

// Under the lock: how many admins there are besides `exceptUserId`
export function otherAdmins(tx: Tx, exceptUserId: string) {
  return tx.user.count({ where: { role: 'ADMIN', NOT: { id: exceptUserId } } });
}

// Under the lock: the longest-standing admin other than `exceptUserId`
export async function longestStandingOtherAdmin(tx: Tx, exceptUserId: string) {
  const admin = await tx.user.findFirst({
    where: { role: 'ADMIN', NOT: { id: exceptUserId } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  return admin?.id ?? null;
}
