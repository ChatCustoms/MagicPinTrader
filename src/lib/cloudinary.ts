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

// Every user uploads into their own folder, chosen by the server.
const FOLDER_ROOT = 'magicpintrader/users';

export function userUploadFolder(userId: string): string {
  return `${FOLDER_ROOT}/${userId}`;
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

// True only for an image delivered from this app's Cloudinary account.
// With userId, the image must also be inside that user's upload folder,
// so nobody can attach images they didn't upload themselves.
export function isOwnCloudinaryUrl(value: string, userId?: string): boolean {
  if (!CLOUD_NAME || value.length > 500) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') return false;
  if (url.search || url.hash) return false;

  const folder = userId ? escapeRegex(userUploadFolder(userId)) : `${escapeRegex(FOLDER_ROOT)}/[A-Za-z0-9_-]+`;
  const pattern = new RegExp(
    `^/${escapeRegex(CLOUD_NAME)}/image/upload/(v\\d+/)?${folder}/[A-Za-z0-9_-]+\\.jpg$`
  );
  return pattern.test(url.pathname);
}
