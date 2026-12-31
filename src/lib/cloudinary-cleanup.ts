// Server-only. Removes photo files from Cloudinary once nothing uses them.
//
// Two ways in:
//   - deleteFilesLater(urls): call right after a database change that
//     dropped photo URLs (photo/pin/account deleted, picture replaced). The
//     deletion runs after the response is sent; failures are only logged.
//   - sweepUnusedFiles(): the admin "Clean up unused photos" button. Lists
//     the site's upload folder and removes files no record uses that are
//     over 24 hours old (abandoned uploads, anything missed above).
//
// Only files in the site's own upload folder are ever touched, and a file
// still used by any record (pin photo, profile picture, photo of a copy) is
// always kept (including a photo contribution still waiting for review).

import { after } from 'next/server';
import cloudinary, { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

const FOLDER_PREFIX = 'magicpintrader/users/';
const GRACE_HOURS = 24;

// "https://res.cloudinary.com/<cloud>/image/upload/v123/magicpintrader/users/u/abc.jpg"
//   -> "magicpintrader/users/u/abc"; null for anything not in our folder
export function publicIdOf(url: string | null | undefined): string | null {
  if (!url || !isOwnCloudinaryUrl(url)) return null;
  const m = new URL(url).pathname.match(/\/image\/upload\/(?:v\d+\/)?(magicpintrader\/users\/.+)\.jpg$/);
  return m ? m[1] : null;
}

// Public ids of every file a record still uses. A photo contribution
// waiting for review counts: its file becomes a pin photo if approved.
async function usedPublicIds(): Promise<Set<string>> {
  const [photos, users, items, waiting] = await Promise.all([
    prisma.photo.findMany({ select: { url: true } }),
    prisma.user.findMany({ where: { profileImage: { not: null } }, select: { profileImage: true } }),
    prisma.collectionItem.findMany({ where: { photoUrl: { not: null } }, select: { photoUrl: true } }),
    prisma.photoContribution.findMany({ where: { status: 'PENDING' }, select: { url: true } }),
  ]);
  const used = new Set<string>();
  for (const u of [
    ...photos.map((p) => p.url), ...users.map((u) => u.profileImage), ...items.map((i) => i.photoUrl), ...waiting.map((c) => c.url),
  ]) {
    const id = publicIdOf(u);
    if (id) used.add(id);
  }
  return used;
}

// Deletes these files now, except ones a record still uses
export async function deleteUnusedFiles(urls: (string | null | undefined)[]): Promise<number> {
  const ids = [...new Set(urls.map(publicIdOf).filter((x): x is string => !!x))];
  if (ids.length === 0 || !process.env.CLOUDINARY_API_SECRET) return 0;

  const used = await usedPublicIds();
  let deleted = 0;
  for (const id of ids.filter((i) => !used.has(i))) {
    try {
      const res = await cloudinary.uploader.destroy(id, { invalidate: true });
      if (res.result === 'ok' || res.result === 'not found') deleted++;
    } catch (error) {
      logError('Cloudinary delete failed (the cleanup button will retry)', error);
    }
  }
  return deleted;
}

// Schedule deleteUnusedFiles after the response. Call only once the
// database change has succeeded.
export function deleteFilesLater(urls: (string | null | undefined)[]) {
  if (!urls.some((u) => publicIdOf(u))) return;
  after(async () => {
    try {
      await deleteUnusedFiles(urls);
    } catch (error) {
      logError('Cloudinary cleanup after response failed', error);
    }
  });
}

export interface SweepResult {
  totalFiles: number; // in the site's upload folder
  usedFiles: number;
  recentUnused: number; // unused but newer than the grace period: kept
  unused: { publicId: string; bytes: number; createdAt: string }[]; // to delete
  unusedBytes: number;
  deleted?: number;
}

// The admin cleanup. With dryRun, only reports what would be deleted.
export async function sweepUnusedFiles(dryRun: boolean): Promise<SweepResult> {
  type Resource = { public_id: string; bytes: number; created_at: string };
  const files: Resource[] = [];
  let cursor: string | undefined;
  do {
    const page = await cloudinary.api.resources({
      type: 'upload',
      resource_type: 'image',
      prefix: FOLDER_PREFIX,
      max_results: 500,
      ...(cursor && { next_cursor: cursor }),
    });
    files.push(...(page.resources as Resource[]));
    cursor = page.next_cursor;
  } while (cursor && files.length < 20_000);

  const used = await usedPublicIds();
  const cutoff = Date.now() - GRACE_HOURS * 60 * 60 * 1000;
  const unusedAll = files.filter((f) => !used.has(f.public_id));
  const unused = unusedAll.filter((f) => Date.parse(f.created_at) < cutoff);

  const result: SweepResult = {
    totalFiles: files.length,
    usedFiles: files.length - unusedAll.length,
    recentUnused: unusedAll.length - unused.length,
    unused: unused.map((f) => ({ publicId: f.public_id, bytes: f.bytes, createdAt: f.created_at })),
    unusedBytes: unused.reduce((s, f) => s + f.bytes, 0),
  };
  if (dryRun) return result;

  // Up to 100 per call. Re-checked against the database just before
  // deleting, in case a file was attached since the listing.
  const stillUsed = await usedPublicIds();
  const ids = unused.map((f) => f.public_id).filter((id) => !stillUsed.has(id));
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const res = await cloudinary.api.delete_resources(ids.slice(i, i + 100), { invalidate: true });
    deleted += Object.values(res.deleted as Record<string, string>).filter((v) => v === 'deleted' || v === 'not_found').length;
  }
  return { ...result, deleted };
}
