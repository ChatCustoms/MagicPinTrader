// Server-only. Removes photo files from Cloudinary once nothing uses them.
//
// Two ways in:
//   - deleteFilesLater(urls): call right after a database change that
//     dropped photo URLs (photo/pin/account deleted, picture replaced,
//     contribution rejected). The deletion runs after the response is sent;
//     failures are only logged.
//   - sweepUnusedFiles(): the admin "Clean up unused photos" button. Lists
//     this environment's upload folder and removes files no record uses that
//     are over 24 hours old (abandoned uploads, anything missed above).
//
// Only files in this environment's own folder root are ever touched (see
// folderRoot in src/lib/cloudinary.ts): every public id is checked with
// isOwnedPublicId immediately before each destroy / delete_resources call,
// whatever check came earlier. A file still used by any record (pin photo,
// profile picture, photo of a copy, photo contribution waiting for review)
// is always kept. With no valid folder root nothing is deleted.

import { after } from 'next/server';
import cloudinary, { folderRoot, folderRootProblem, isOwnCloudinaryUrl, isOwnedPublicId, CloudinaryConfigError } from '@/lib/cloudinary';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';

const GRACE_HOURS = 24;

// Sweep safety limit. Normally only a few abandoned uploads are unused. A
// sweep that finds many more (the site pointed at the wrong or an empty
// database, or at another environment's folder) refuses to delete anything
// and reports why; nothing overrides that from the button. A refused sweep
// deletes nothing: someone has to look into it.
//   Refuse when the files to delete number more than maxUnusedFiles, or
//   more than maxUnusedShare of the folder once past smallFolderAllowance
//   (so a tiny preview folder with a few leftovers can still be cleaned).
export const SWEEP_LIMITS = {
  maxUnusedFiles: 200,
  maxUnusedShare: 0.25,
  smallFolderAllowance: 20,
};
export type SweepLimits = typeof SWEEP_LIMITS;

// "https://res.cloudinary.com/<cloud>/image/upload/v123/<root>/users/u/abc.jpg"
//   -> "<root>/users/u/abc"; null for anything not in this environment's folder
export function publicIdOf(url: string | null | undefined): string | null {
  if (!url || !isOwnCloudinaryUrl(url)) return null;
  const m = new URL(url).pathname.match(/\/image\/upload\/(?:v\d+\/)?(.+)\.jpg$/);
  return m && isOwnedPublicId(m[1]) ? m[1] : null;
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
  if (ids.length === 0 || !process.env.CLOUDINARY_API_SECRET || !folderRoot()) return 0;

  const used = await usedPublicIds();
  let deleted = 0;
  for (const id of ids.filter((i) => !used.has(i))) {
    // Ownership, checked again right before the call
    if (!isOwnedPublicId(id)) {
      logError('Cloudinary delete skipped: file outside this environment\'s folder', new Error('not owned'));
      continue;
    }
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
  totalFiles: number; // in this environment's upload folder
  usedFiles: number;
  recentUnused: number; // unused but newer than the grace period: kept
  unused: { publicId: string; bytes: number; createdAt: string }[]; // to delete
  unusedBytes: number;
  ignoredFiles: number; // listed but not a file this app made: never deleted
  refusal: string | null; // set when the safety limit blocks deletion
  deleted?: number;
}

// Why a sweep with these numbers must not delete anything, or null
export function sweepRefusal(unusedCount: number, totalFiles: number, limits: SweepLimits = SWEEP_LIMITS): string | null {
  if (unusedCount > limits.maxUnusedFiles) {
    return `${unusedCount} files look unused, more than the safety limit of ${limits.maxUnusedFiles}. Nothing was deleted: check that this site uses the right database and Cloudinary folder.`;
  }
  if (unusedCount > limits.smallFolderAllowance && unusedCount > limits.maxUnusedShare * totalFiles) {
    return `${unusedCount} of ${totalFiles} files look unused, more than ${Math.round(limits.maxUnusedShare * 100)}% of the folder. Nothing was deleted: check that this site uses the right database and Cloudinary folder.`;
  }
  return null;
}

// The admin cleanup. With dryRun, only reports what would be deleted
// (and whether the safety limit would refuse). Lists only
// "<this environment's root>/users/".
export async function sweepUnusedFiles(dryRun: boolean, limits: SweepLimits = SWEEP_LIMITS): Promise<SweepResult> {
  const root = folderRoot();
  if (!root) throw new CloudinaryConfigError(folderRootProblem() ?? 'No Cloudinary folder root');
  const prefix = `${root}/users/`; // the trailing "/" keeps "<root>-other/" out

  type Resource = { public_id: string; bytes: number; created_at: string };
  const listed: Resource[] = [];
  let cursor: string | undefined;
  do {
    const page = await cloudinary.api.resources({
      type: 'upload',
      resource_type: 'image',
      prefix,
      max_results: 500,
      ...(cursor && { next_cursor: cursor }),
    });
    listed.push(...(page.resources as Resource[]));
    cursor = page.next_cursor;
  } while (cursor && listed.length < 20_000);

  // Only files this app could have made in this root are candidates
  const files = listed.filter((f) => isOwnedPublicId(f.public_id));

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
    ignoredFiles: listed.length - files.length,
    refusal: sweepRefusal(unused.length, files.length, limits),
  };
  if (dryRun || result.refusal) return result;

  // Up to 100 per call. Re-checked against the database just before
  // deleting, in case a file was attached since the listing, and each id
  // checked for ownership again right before the call.
  const stillUsed = await usedPublicIds();
  const ids = unused.map((f) => f.public_id).filter((id) => !stillUsed.has(id));
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100).filter((id) => isOwnedPublicId(id)); // ownership, right before the call
    if (batch.length === 0) continue;
    const res = await cloudinary.api.delete_resources(batch, { invalidate: true });
    deleted += Object.values(res.deleted as Record<string, string>).filter((v) => v === 'deleted' || v === 'not_found').length;
  }
  return { ...result, deleted };
}
