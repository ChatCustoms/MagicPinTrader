// Deleting a user account (by an admin, or by the user with their password).
//
// What happens:
//   - their collection, wishlist, trade listings and filed reports go
//     (database cascades from User)
//   - pins they submitted that nobody else owns and that are not approved are
//     deleted, with their photos, fingerprints and reports (cascades from Pin)
//   - every other pin they submitted stays in the catalog and is reassigned to
//     the new owner (the deleting admin, or the longest-standing admin)
//   - photos/fingerprints they added to kept pins stay (uploader set to null)
//   - their password reset tokens go
//   - sets they submitted that were never approved are deleted (the pins in
//     them stay); approved and archived sets stay, without a contributor;
//     their waiting suggested fixes are deleted, decided ones stay unattributed
// Their sessions end on the next request: the JWT callback in auth.ts drops
// sessions whose user no longer exists.
//
// Returns the photo URLs the deleted records used (profile picture, deleted
// pins' photos, photos of their copies), for removal from Cloudinary.
//
// Concurrency. Each attempt is one transaction that locks, in the order in
// pin-lock.ts:
//   0. the admin lock (admin-guard.ts), then checks the last-admin rule and
//      the new owner under it
//   1. every pin the account or its cascades touch          (connectedPins)
//   3. every set the account or its cascades touch          (connectedSets)
//   4. the user row itself, FOR UPDATE: from here on nothing new can point
//      at the user (that needs FOR KEY SHARE on this row), and anything that
//      was pointing at it in flight has committed
// then looks for connected pins and sets again. If any appeared after they
// were locked, the attempt is rolled back and a fresh one starts (at most
// MAX_ATTEMPTS, then 409). Only then is anything deleted, so every row the
// deletion and its cascades change was locked in order beforehand.

import { Prisma } from '@prisma/client';
import { AdminGuardError, lockAdminMembership, longestStandingOtherAdmin, otherAdmins } from '@/lib/admin-guard';
import { isLockConflict, lockUsers, lockedTransaction, retryTransaction, type Tx } from '@/lib/pin-lock';

export class DeleteUserError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message);
  }
}

const MAX_ATTEMPTS = 3;
const DELETABLE_SET = Prisma.sql`('PENDING', 'NEEDS_REVISION', 'REJECTED')`;

// Something connected to the account appeared after it was locked
class RetryDeletion extends Error {}

// Every pin the deletion or its cascades write to: pins they submitted
// (reassigned or deleted) or moderated (moderator set to null), pins merged
// into ones they submitted (link cleared if those are deleted), and the pins
// of their collection items, photos, fingerprints, reports (filed or
// resolved), photo contributions (sent or reviewed), trade offers (either
// side) and deletable sets (links, covers)
function connectedPins(userId: string, lock: boolean) {
  const pins = Prisma.sql`
    SELECT id FROM "Pin" WHERE "createdById" = ${userId} OR "moderatedById" = ${userId}
    UNION SELECT id FROM "Pin" WHERE "duplicateOfId" IN (SELECT id FROM "Pin" WHERE "createdById" = ${userId})
    UNION SELECT "pinId" FROM "CollectionItem" WHERE "userId" = ${userId}
    UNION SELECT "pinId" FROM "Photo" WHERE "uploadedById" = ${userId}
    UNION SELECT "pinId" FROM "PinFingerprint" WHERE "createdById" = ${userId}
    UNION SELECT "pinId" FROM "Report" WHERE "reporterId" = ${userId} OR "resolvedById" = ${userId}
    UNION SELECT "pinId" FROM "PhotoContribution" WHERE "contributorId" = ${userId} OR "reviewedById" = ${userId}
    UNION SELECT toi."pinId" FROM "TradeOfferItem" toi JOIN "TradeOffer" o ON o.id = toi."offerId"
          WHERE o."fromUserId" = ${userId} OR o."toUserId" = ${userId}
    UNION SELECT ps."pinId" FROM "PinOnSet" ps JOIN "Set" s ON s.id = ps."setId"
          WHERE s."createdById" = ${userId} AND s.status::text IN ${DELETABLE_SET}
    UNION SELECT s."coverPinId" FROM "Set" s
          WHERE s."createdById" = ${userId} AND s.status::text IN ${DELETABLE_SET} AND s."coverPinId" IS NOT NULL`;
  return lock
    ? Prisma.sql`SELECT id FROM "Pin" WHERE id IN (${pins}) ORDER BY id FOR UPDATE`
    : Prisma.sql`SELECT id FROM "Pin" WHERE id IN (${pins})`;
}

// Every set the deletion or its cascades write to: sets they submitted
// (deleted, or contributor set to null) or moderated (moderator set to
// null), and sets whose cover is a pin they submitted (cleared if deleted)
function connectedSets(userId: string, lock: boolean) {
  const sets = Prisma.sql`
    SELECT id FROM "Set" WHERE "createdById" = ${userId} OR "moderatedById" = ${userId}
       OR "coverPinId" IN (SELECT id FROM "Pin" WHERE "createdById" = ${userId})`;
  return lock ? Prisma.sql`${sets} ORDER BY id FOR UPDATE` : sets;
}

const idsOf = async (tx: Tx, query: Prisma.Sql) => new Set((await tx.$queryRaw<{ id: string }[]>(query)).map((r) => r.id));

export interface DeleteUserHooks {
  // Tests only: runs once the pins and sets are locked, before the user row
  beforeUserLock?: (attempt: number) => Promise<void>;
}

// newOwnerId: the admin who takes over their kept catalog pins (the admin
// deleting them), or null for the longest-standing other admin (a user
// deleting their own account). Either way it is checked under the admin lock.
export async function deleteUserAccount(
  userId: string,
  newOwnerId: string | null,
  hooks: DeleteUserHooks = {}
): Promise<(string | null)[]> {
  if (userId === newOwnerId) throw new DeleteUserError('Cannot hand pins to the user being deleted');

  try {
    return await retryTransaction(
      MAX_ATTEMPTS,
      (e) => e instanceof RetryDeletion || isLockConflict(e),
      (attempt) => lockedTransaction((tx) => deleteLocked(tx, userId, newOwnerId, attempt, hooks))
    );
  } catch (error) {
    if (error instanceof RetryDeletion || isLockConflict(error)) {
      throw new DeleteUserError('The account changed while it was being deleted. Please try again.', 409);
    }
    if (error instanceof AdminGuardError) throw new DeleteUserError(error.message, error.status);
    throw error;
  }
}

async function deleteLocked(tx: Tx, userId: string, newOwnerId: string | null, attempt: number, hooks: DeleteUserHooks) {
  // ---- Level 0: one admin-changing operation at a time ----
  await lockAdminMembership(tx);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, role: true, profileImage: true } });
  if (!user) throw new DeleteUserError('User not found', 404);

  // Never leave the site without an admin
  if (user.role === 'ADMIN' && (await otherAdmins(tx, userId)) === 0) {
    throw new DeleteUserError('The last admin cannot be deleted');
  }
  let ownerId = newOwnerId;
  if (ownerId === null) {
    ownerId = await longestStandingOtherAdmin(tx, userId);
    if (!ownerId) throw new DeleteUserError('The last admin cannot be deleted');
  } else {
    const owner = await tx.user.findUnique({ where: { id: ownerId }, select: { role: true } });
    if (owner?.role !== 'ADMIN') throw new DeleteUserError('Only admins can delete users', 403);
  }

  // ---- Levels 1 and 3: every pin and set the deletion touches ----
  const pins = await idsOf(tx, connectedPins(userId, true));
  const sets = await idsOf(tx, connectedSets(userId, true));
  await hooks.beforeUserLock?.(attempt);

  // ---- Level 4: the user (FOR UPDATE) and the new owner (FOR KEY SHARE:
  // it must still exist when pins point at it), in ascending id order ----
  const users = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id = ANY(${[userId, ownerId]}::text[]) ORDER BY id`;
  let lockedCount = 0;
  for (const { id } of users) {
    lockedCount += (await lockUsers(tx, [id], id === userId ? 'update' : 'key share')).length;
  }
  if (lockedCount !== 2) throw new RetryDeletion(); // one was deleted in between

  // Nothing new can point at the user now: anything found here that wasn't
  // locked arrived in between, so start again with it included
  const pinsNow = await idsOf(tx, connectedPins(userId, false));
  const setsNow = await idsOf(tx, connectedSets(userId, false));
  if ([...pinsNow].some((id) => !pins.has(id)) || [...setsNow].some((id) => !sets.has(id))) {
    throw new RetryDeletion();
  }

  // ---- The deletion itself (unchanged), on locked rows only ----
  const submitted = await tx.pin.findMany({
    where: { createdById: userId },
    select: {
      id: true,
      status: true,
      collectionItems: { where: { NOT: { userId } }, select: { id: true }, take: 1 },
    },
  });
  const remove = submitted
    .filter((p) => p.status !== 'APPROVED' && p.collectionItems.length === 0)
    .map((p) => p.id);
  const keep = submitted.filter((p) => !remove.includes(p.id)).map((p) => p.id);

  const files: (string | null)[] = [user.profileImage];
  files.push(...(await tx.collectionItem.findMany({ where: { userId }, select: { photoUrl: true } })).map((i) => i.photoUrl));
  // Their photo contributions still waiting for review go with the account
  // (cascade); approved ones are pin photos by now and stay
  files.push(...(await tx.photoContribution.findMany({ where: { contributorId: userId, status: 'PENDING' }, select: { url: true } })).map((c) => c.url));
  if (remove.length > 0) {
    files.push(...(await tx.photo.findMany({ where: { pinId: { in: remove } }, select: { url: true } })).map((p) => p.url));
  }

  if (keep.length > 0) {
    await tx.pin.updateMany({ where: { id: { in: keep } }, data: { createdById: ownerId } });
  }
  if (remove.length > 0) {
    // Their own items for these pins first (items block deleting a pin)
    await tx.collectionItem.deleteMany({ where: { userId, pinId: { in: remove } } });
    await tx.pin.deleteMany({ where: { id: { in: remove } } });
  }

  await tx.set.deleteMany({ where: { createdById: userId, status: { in: ['PENDING', 'NEEDS_REVISION', 'REJECTED'] } } });
  // Their waiting suggested fixes go; decided ones stay, unattributed
  await tx.setCorrection.deleteMany({ where: { createdById: userId, status: 'PENDING' } });
  await tx.passwordResetToken.deleteMany({ where: { email: user.email } });
  await tx.user.delete({ where: { id: userId } });
  return files;
}
