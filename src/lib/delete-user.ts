// Deleting a user account (by an admin, or by the user with their password).
//
// What happens:
//   - their collection, wishlist, trade listings and filed reports go
//     (database cascades from User)
//   - pins they submitted that nobody else owns and that are not approved are
//     deleted, with their photos, fingerprints and reports (cascades from Pin)
//   - every other pin they submitted stays in the catalog and is reassigned to
//     `newOwnerId` (the deleting admin, or the longest-standing admin)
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

import { prisma } from '@/lib/prisma';

export class DeleteUserError extends Error {}

// The admin who takes over a self-deleting user's catalog pins
export async function longestStandingAdmin(excludeUserId: string) {
  const admin = await prisma.user.findFirst({
    where: { role: 'ADMIN', NOT: { id: excludeUserId } },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  return admin?.id ?? null;
}

export async function deleteUserAccount(userId: string, newOwnerId: string): Promise<(string | null)[]> {
  if (userId === newOwnerId) throw new DeleteUserError('Cannot hand pins to the user being deleted');

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, role: true, profileImage: true } });
    if (!user) throw new DeleteUserError('User not found');

    // Never leave the site without an admin
    if (user.role === 'ADMIN') {
      const admins = await tx.user.count({ where: { role: 'ADMIN' } });
      if (admins <= 1) throw new DeleteUserError('The last admin cannot be deleted');
    }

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
    if (remove.length > 0) {
      files.push(...(await tx.photo.findMany({ where: { pinId: { in: remove } }, select: { url: true } })).map((p) => p.url));
    }

    if (keep.length > 0) {
      await tx.pin.updateMany({ where: { id: { in: keep } }, data: { createdById: newOwnerId } });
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
  });
}
