import { randomBytes } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';

// Server-only. Photos never pass through our server: the browser resizes
// them and uploads straight to Cloudinary using a signature from
// /api/upload/signature. The server only signs uploads and checks URLs.

const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME;

cloudinary.config({
  cloud_name: CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export default cloudinary;

// ---- Folder root: keeps Production and Preview apart in one account ----
//
// Every file lives at <root>/users/<userId>/<random name>, and everything
// that builds, accepts or deletes a file name gets <root> from here:
//   Production: magicpintrader          (the existing photos; never change it)
//   Preview:    magicpintrader-preview  (any other name, but never "magicpintrader")
//   Local:      whatever CLOUDINARY_FOLDER_ROOT says; no default
// The two roots are siblings, so neither environment's listing, URL check
// or deletion can reach the other's files. With no valid root, uploads are
// refused (503), deletions do nothing and the cleanup sweep refuses to run.
export const PRODUCTION_FOLDER_ROOT = 'magicpintrader';
const ROOT_PATTERN = /^[a-z0-9-]+$/; // one plain name: no slashes, no nesting

export type FolderRootResult = { ok: true; root: string } | { ok: false; problem: string };

// Read on every call (not when the module loads), so a missing or changed
// setting can never leave an old root in use.
export function resolveFolderRoot(
  env: Record<string, string | undefined> = process.env
): FolderRootResult {
  const value = env.CLOUDINARY_FOLDER_ROOT || undefined; // "" counts as unset
  const vercelEnv = env.VERCEL_ENV;
  if (value !== undefined && !ROOT_PATTERN.test(value)) {
    return { ok: false, problem: 'CLOUDINARY_FOLDER_ROOT must be lowercase letters, digits and hyphens only' };
  }
  if (vercelEnv === 'production') {
    // Unset keeps today's behaviour: the live site's photos are all here
    if (value === undefined || value === PRODUCTION_FOLDER_ROOT) return { ok: true, root: PRODUCTION_FOLDER_ROOT };
    return { ok: false, problem: `CLOUDINARY_FOLDER_ROOT must be "${PRODUCTION_FOLDER_ROOT}" in production` };
  }
  if (value === undefined) {
    return { ok: false, problem: 'CLOUDINARY_FOLDER_ROOT is not set' };
  }
  if (vercelEnv === 'preview' && value === PRODUCTION_FOLDER_ROOT) {
    return { ok: false, problem: `CLOUDINARY_FOLDER_ROOT must not be "${PRODUCTION_FOLDER_ROOT}" in a preview` };
  }
  return { ok: true, root: value };
}

// The active root, or null when uploads and deletions must not happen
export function folderRoot(): string | null {
  const r = resolveFolderRoot();
  return r.ok ? r.root : null;
}

// Why there is no usable root (for logs and 503 responses), or null
export function folderRootProblem(): string | null {
  const r = resolveFolderRoot();
  return r.ok ? null : r.problem;
}

export class CloudinaryConfigError extends Error {}

// Every user uploads into their own folder, chosen by the server.
export function userUploadFolder(userId: string): string {
  const root = folderRoot();
  if (!root) throw new CloudinaryConfigError(folderRootProblem() ?? 'No Cloudinary folder root');
  return `${root}/users/${userId}`;
}

const SEGMENT = '[A-Za-z0-9_-]+';

// True only for "<active root>/users/<user>/<name>": exactly that shape,
// letters, digits, "_" and "-" only, so no other root, no nesting, no
// ".." and no extension. Checked immediately before every deletion.
export function isOwnedPublicId(id: unknown): id is string {
  const root = folderRoot();
  if (!root || typeof id !== 'string' || id.length > 300) return false;
  return new RegExp(`^${escapeRegex(root)}/users/${SEGMENT}/${SEGMENT}$`).test(id);
}

export function assertOwnedPublicId(id: unknown): asserts id is string {
  if (!isOwnedPublicId(id)) throw new CloudinaryConfigError('File is outside this environment\'s Cloudinary folder');
}

// These exact parameters are signed, so the browser has to send them
// unchanged: Cloudinary rejects the upload if any were altered.
// - public_id: a random name in the user's folder, chosen here. With
//   overwrite=false, uploading again with the same signature finds that
//   name taken and stores nothing new, so one signature makes at most one
//   file (a signature otherwise stays valid for an hour, for any number of
//   uploads). The full path goes in public_id rather than in `folder`, which
//   gives the same delivery URL in Cloudinary's fixed and dynamic folder modes.
// - allowed_formats: only JPEG (the browser re-encodes every photo to JPEG)
// - transformation: Cloudinary shrinks anything larger than 1600px on
//   its way in, as a backstop to the browser's own resize to 1024px
export function signUpload(userId: string) {
  const params = {
    timestamp: Math.round(Date.now() / 1000),
    public_id: `${userUploadFolder(userId)}/${randomBytes(16).toString('base64url')}`,
    overwrite: 'false',
    allowed_formats: 'jpg',
    transformation: 'c_limit,w_1600,h_1600',
  };
  const signature = cloudinary.utils.api_sign_request(
    params,
    process.env.CLOUDINARY_API_SECRET!
  );
  return {
    ...params,
    signature,
    apiKey: process.env.CLOUDINARY_API_KEY!,
    cloudName: CLOUD_NAME!,
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// True only for an image delivered from this app's Cloudinary account, in
// this environment's folder root. With userId, the image must also be
// inside that user's upload folder, so nobody can attach images they
// didn't upload themselves.
export function isOwnCloudinaryUrl(value: string, userId?: string): boolean {
  const root = folderRoot();
  if (!CLOUD_NAME || !root || value.length > 500) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') return false;
  if (url.search || url.hash) return false;

  const folder = userId ? escapeRegex(`${root}/users/${userId}`) : `${escapeRegex(root)}/users/${SEGMENT}`;
  const pattern = new RegExp(
    `^/${escapeRegex(CLOUD_NAME)}/image/upload/(v\\d+/)?${folder}/[A-Za-z0-9_-]+\\.jpg$`
  );
  return pattern.test(url.pathname);
}
