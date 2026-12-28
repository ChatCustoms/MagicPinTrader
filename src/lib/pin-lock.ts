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
//   2. CollectionItem rows                lockItemsOfPins(), lockItem()
//   3. Set rows                           lockSets()
//   4. User rows                          lockUsers(); also, implicitly, the
//      FOR KEY SHARE that Postgres takes on a User row when a row pointing at
//      it is inserted. Writes that point at a user AND at a level 5 row (a
//      trade message, a set history entry) take the user explicitly first.
//   5. everything else (offers, listings, photos, fingerprints, reports,
//      pin links, corrections, history, messages): locked by the writes
//
// KNOWN EXCEPTION (not removed). Accepting or confirming a trade offer
// (actOnOffer in trade-offers.ts) changes the offer row (level 5) before it
// changes the traders' collection items (level 2) when the copies change
// hands. It takes the offer's pins (level 1, shared) before anything else,
// and a merge or an account deletion needs one of those pins FOR UPDATE, so
// neither can interleave with it. Two trades (or a trade and a bulk add)
// crossing the same collection items can still deadlock; Postgres then
// rolls one back whole and the caller gets "try again" (409). Removing the
// exception would mean locking every item involved, including ones about to
// be created, before the offer is changed.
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
import { canSeePin, type Viewer } from '@/lib/pin-access';

export type Tx = Prisma.TransactionClient;

const LOCK_TIMEOUT = '4s'; // constant: SET LOCAL takes no parameters
const TRANSACTION_TIMEOUT_MS = 15_000; // well above LOCK_TIMEOUT: a wait fails as a lock timeout, not a Prisma timeout

// A conflict the caller reports with its status (409 unless the pin is gone,
// 404, or the caller found under the locks they may no longer change it, 403)
export class PinConflict extends Error {
  constructor(message: string, readonly keptPinId?: string, readonly status: 403 | 404 | 409 = 409) {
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

// Level 2. Locks one collection item (FOR UPDATE), only while holding its pin
export async function lockItem(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CollectionItem" WHERE id = ${id} FOR UPDATE`;
  return rows.length === 1;
}

// Level 3. Locks these sets, ascending. 'no key update' allows others to keep
// adding rows that point at the set (FOR KEY SHARE) but not to change it;
// 'key share' is what adding a row that points at the set (a pin link, a
// follow) needs, taken explicitly so it comes before any user lock. 'share'
// also keeps the set from changing at all (status, owner) while the caller
// checks it and adds links that depend on that check.
export async function lockSets(tx: Tx, ids: string[], mode: 'update' | 'no key update' | 'share' | 'key share'): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const lock = {
    update: Prisma.sql`FOR UPDATE`,
    'no key update': Prisma.sql`FOR NO KEY UPDATE`,
    share: Prisma.sql`FOR SHARE`,
    'key share': Prisma.sql`FOR KEY SHARE`,
  }[mode];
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
export function requireActivePin<T extends { duplicateOfId: string | null }>(pin: T | undefined | null): T {
  if (!pin) throw new PinConflict('Pin not found', undefined, 404);
  if (pin.duplicateOfId) throw new PinConflict('This pin was merged into another pin.', pin.duplicateOfId);
  return pin;
}

// Locks one pin before changing it or adding to it, and checks it under the
// lock: missing or not visible to the viewer -> 404, merged -> 409 (with the
// kept pin). Permission to edit stays with the caller.
export async function lockPinToChange(tx: Tx, id: string, viewer: Viewer, mode: 'share' | 'update' = 'share') {
  const [pin] = await lockPins(tx, [id], mode);
  if (!pin || !canSeePin(pin, viewer)) throw new PinConflict('Pin not found', undefined, 404);
  return requireActivePin(pin);
}

// A pin was merged into one we hadn't locked between reading and locking:
// the caller starts again in a new transaction
export class RetryAttach extends Error {}

// Read, lock the whole set, verify: for adding pins to a collection or
// wishlist. Reads the requested pins and the pins they were merged into,
// locks all of them at once (FOR SHARE, ascending), and decides from the
// locked rows where each request goes:
//   - a pin the viewer may see: itself
//   - a pin merged into another, both approved: the kept pin
//   - anything else (missing, hidden, merged while pending): null
// Never locks a kept pin after the duplicate. If a pin turns out to have been
// merged into a pin outside the locked set, throws RetryAttach; on the last
// try (`lastTry`) such a pin counts as unavailable instead.
export async function lockPinsForCollecting(tx: Tx, viewer: Viewer, requested: string[], lastTry: boolean) {
  const before = await tx.pin.findMany({ where: { id: { in: requested } }, select: { duplicateOfId: true } });
  const targets = before.map((p) => p.duplicateOfId).filter((id): id is string => id !== null);
  const locked = new Map((await lockPins(tx, [...requested, ...targets], 'share')).map((p) => [p.id, p]));

  const resolved = new Map<string, string | null>();
  for (const id of requested) {
    const pin = locked.get(id);
    if (!pin) {
      resolved.set(id, null);
    } else if (!pin.duplicateOfId) {
      resolved.set(id, canSeePin(pin, viewer) ? id : null);
    } else {
      const kept = locked.get(pin.duplicateOfId);
      if (!kept && !lastTry) throw new RetryAttach();
      const usable = kept && pin.status === 'APPROVED' && kept.status === 'APPROVED' && !kept.duplicateOfId;
      resolved.set(id, usable ? kept.id : null);
    }
  }
  return resolved;
}
