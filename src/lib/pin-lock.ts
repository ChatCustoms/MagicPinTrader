// Row locks shared by every operation that changes pins or what hangs off
// them (merges, moderation, deleting pins and accounts).
//
// THE LOCK ORDER. Every transaction takes its locks in this order, and within
// a level in ascending id order, and never goes back to a lower level once
// it holds a higher one. Two transactions that follow it can wait for each
// other but can never deadlock.
//
//   0. the admin lock (admin-guard.ts): only account deletion and role changes
//   1. Pin rows                          lockPins()
//   2. CollectionItem rows                lockItems()
//   3. Set rows                           lockSets()
//   4. User rows                          lockUsers(); also, implicitly, the
//      FOR KEY SHARE that Postgres takes on a User row when a row pointing at
//      it is inserted. Writes that point at a user AND at a level 5 row (a
//      trade message, a set history entry) take the user explicitly first.
//   5. everything else (offers, listings, photos, fingerprints, reports,
//      pin links, corrections, history, messages): locked by the writes
//
// Postgres facts this relies on: inserting a row (or changing a column that
// points elsewhere) takes FOR KEY SHARE on the row it points at; FOR UPDATE
// conflicts with every row lock, a plain UPDATE's FOR NO KEY UPDATE does not
// conflict with FOR KEY SHARE; a lock the transaction already holds never
// waits; "SELECT ... ORDER BY id FOR ..." locks rows in that order and, after
// waiting, returns each row as it is now.
//
// Every locking transaction runs through lockedTransaction(): a lock wait
// longer than LOCK_TIMEOUT fails (55P03) instead of holding up the request,
// and isLockConflict() turns that, or a deadlock Postgres broke (40P01), into
// "try again" (409) for the caller.

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

export type Tx = Prisma.TransactionClient;

const LOCK_TIMEOUT = '4s'; // constant: SET LOCAL takes no parameters
const TRANSACTION_TIMEOUT_MS = 15_000; // well above LOCK_TIMEOUT: a wait fails as a lock timeout, not a Prisma timeout

// A conflict the caller can report as 409 (with a message for the user)
export class PinConflict extends Error {
  constructor(message: string, readonly keptPinId?: string, readonly status: 404 | 409 = 409) {
    super(message);
  }
}

export const TRY_AGAIN = 'Someone else changed this at the same moment. Please try again.';

// An interactive transaction with a bounded lock wait
export function lockedTransaction<T>(fn: (tx: Tx) => Promise<T>, opts: { timeout?: number } = {}) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
      return fn(tx);
    },
    { timeout: opts.timeout ?? TRANSACTION_TIMEOUT_MS, maxWait: 5_000 }
  );
}

// A lock wait that timed out, a deadlock Postgres broke, or a transaction
// Prisma closed for running too long. All mean "nothing was changed; try again".
export function isLockConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034' || error.code === 'P2028') return true;
    const pgCode = (error.meta as { code?: unknown } | undefined)?.code;
    if (pgCode === '40P01' || pgCode === '55P03') return true;
  }
  const message = error instanceof Error ? error.message : '';
  return /deadlock detected|lock timeout|\b40P01\b|\b55P03\b/i.test(message);
}

// Runs `attempt` up to `attempts` times, each in its own new transaction,
// while it fails with an error `retryable` accepts. The last error is thrown.
export async function retryTransaction<T>(attempts: number, retryable: (e: unknown) => boolean, attempt: (n: number) => Promise<T>) {
  for (let n = 1; ; n++) {
    try {
      return await attempt(n);
    } catch (error) {
      if (n >= attempts || !retryable(error)) throw error;
    }
  }
}

export interface LockedPin {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PENDING_DELETION';
  createdById: string;
  duplicateOfId: string | null;
}

// Level 1. Locks the pins that exist among `ids`, in ascending id order, and
// returns them as they are now. 'share' for adding things to a pin, 'update'
// for changing or removing the pin itself (or merging it).
export async function lockPins(tx: Tx, ids: string[], mode: 'share' | 'update'): Promise<LockedPin[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const lock = mode === 'update' ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR SHARE`;
  return tx.$queryRaw<LockedPin[]>`
    SELECT id, status::text AS status, "createdById", "duplicateOfId"
    FROM "Pin" WHERE id = ANY(${unique}::text[]) ORDER BY id ${lock}`;
}

// Level 2. Locks every collection item on these pins, ascending. Only while
// holding the pins themselves (level 1).
export async function lockItemsOfPins(tx: Tx, pinIds: string[]): Promise<string[]> {
  if (pinIds.length === 0) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "CollectionItem" WHERE "pinId" = ANY(${pinIds}::text[]) ORDER BY id FOR UPDATE`;
  return rows.map((r) => r.id);
}

// Level 3. Locks these sets, ascending. 'no key update' allows others to keep
// adding rows that point at the set (FOR KEY SHARE) but not to change it.
export async function lockSets(tx: Tx, ids: string[], mode: 'update' | 'no key update'): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const lock = mode === 'update' ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR NO KEY UPDATE`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Set" WHERE id = ANY(${unique}::text[]) ORDER BY id ${lock}`;
  return rows.map((r) => r.id);
}

// Level 4. Locks these users, ascending. 'key share' only keeps the user from
// being deleted until the transaction ends (what pointing at them needs);
// 'update' is for deleting the user or changing their role.
export async function lockUsers(tx: Tx, ids: string[], mode: 'key share' | 'update'): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const lock = mode === 'update' ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR KEY SHARE`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id = ANY(${unique}::text[]) ORDER BY id ${lock}`;
  return rows.map((r) => r.id);
}

// Things may only be added to a pin that is still in the catalog: never to
// one merged into another (the caller is told which pin was kept)
export function requireActivePin(pin: LockedPin | undefined): LockedPin {
  if (!pin) throw new PinConflict('Pin not found', undefined, 404);
  if (pin.duplicateOfId) throw new PinConflict('This pin was merged into another pin.', pin.duplicateOfId);
  return pin;
}
