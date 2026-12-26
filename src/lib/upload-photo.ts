// Browser-only photo pipeline: resize, re-encode to JPEG, upload directly
// to Cloudinary. Re-encoding through a canvas also drops all EXIF metadata,
// including GPS location. JPEG (not WebP) for Safari compatibility.

const MAX_DIMENSION = 1024;
const JPEG_QUALITY = 0.85;
const MAX_INPUT_BYTES = 30 * 1024 * 1024; // phone photos are well under this

export class PhotoUploadError extends Error {}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new PhotoUploadError(`Couldn't read ${file.name}. Try a JPEG or PNG photo.`));
    };
    img.src = url;
  });
}

// Modern browsers apply the photo's EXIF rotation when drawing an <img>,
// so portrait phone photos come out the right way up.
export async function resizeToJpeg(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new PhotoUploadError(`${file.name} is not an image`);
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new PhotoUploadError(`${file.name} is too large`);
  }

  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoUploadError('Your browser could not process this photo');
  // White background so transparent PNGs don't turn black as JPEG
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new PhotoUploadError('Could not encode the photo'))),
      'image/jpeg',
      JPEG_QUALITY
    );
  });
}

interface UploadSignature {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  public_id: string;
  overwrite: string;
  allowed_formats: string;
  transformation: string;
  signature: string;
}

// Returns the Cloudinary https URL of the uploaded photo.
export async function uploadPhoto(file: File): Promise<string> {
  const jpeg = await resizeToJpeg(file);

  const sigRes = await fetch('/api/upload/signature', { method: 'POST' });
  if (!sigRes.ok) {
    const data = await sigRes.json().catch(() => ({}));
    throw new PhotoUploadError(data.error || 'Could not start the upload');
  }
  const sig: UploadSignature = await sigRes.json();

  // Field values must match exactly what the server signed
  const form = new FormData();
  form.append('file', jpeg, 'photo.jpg');
  form.append('api_key', sig.apiKey);
  form.append('timestamp', String(sig.timestamp));
  form.append('public_id', sig.public_id);
  form.append('overwrite', sig.overwrite);
  form.append('allowed_formats', sig.allowed_formats);
  form.append('transformation', sig.transformation);
  form.append('signature', sig.signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.secure_url !== 'string') {
    throw new PhotoUploadError(data?.error?.message || 'Upload failed');
  }
  return data.secure_url;
}
