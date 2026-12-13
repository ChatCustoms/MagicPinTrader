// Bulk Pin Scanner photo handling, in the browser only.
//
// The original photo stays on the device: it is decoded once and kept in
// memory as an <img>, and only reduced copies are drawn from it (a preview
// to show, a smaller one for detection). Crops are cut from the original
// at full resolution, never from a reduced copy.

import type { Rotation } from './types';

export const MAX_FILE_BYTES = 40 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

// Preview: sharp enough to zoom into on a phone, small enough for iPhone
// Safari's canvas memory limit. Detection: smaller still, for speed.
const PREVIEW_MAX = 2048;
const DETECT_MAX = 1200;

export class ScannerImageError extends Error {}

export interface LoadedPhoto {
  file: File;
  img: HTMLImageElement; // the original, full resolution, EXIF-rotated
  width: number;
  height: number;
}

export function checkFile(file: File): string | null {
  // Some phones report an empty type; let the decoder decide then
  if (file.type && !ACCEPTED.includes(file.type)) {
    return 'Choose a JPEG, PNG or WebP photo.';
  }
  if (file.size > MAX_FILE_BYTES) {
    return `That photo is ${Math.round(file.size / 1024 / 1024)} MB. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB: try a lower camera resolution, or crop the photo first.`;
  }
  return null;
}

// Browsers apply the EXIF orientation when decoding an <img>, so a
// portrait phone photo arrives the right way up.
export async function loadPhoto(file: File): Promise<LoadedPhoto> {
  const problem = checkFile(file);
  if (problem) throw new ScannerImageError(problem);

  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new ScannerImageError(
      "This photo couldn't be opened. If it's a HEIC photo from an iPhone, save it as a JPEG and try again."
    );
  }
  // The <img> keeps its decoded pixels; the URL is no longer needed
  URL.revokeObjectURL(url);
  return { file, img, width: img.naturalWidth, height: img.naturalHeight };
}

export function rotatedSize(photo: LoadedPhoto, rotation: Rotation) {
  return rotation % 180 === 0
    ? { width: photo.width, height: photo.height }
    : { width: photo.height, height: photo.width };
}

// Draws (a region of) the original, rotated, into a new canvas of the
// given output size. region is in fractions of the rotated photo.
export function drawRotated(
  photo: LoadedPhoto,
  rotation: Rotation,
  outWidth: number,
  outHeight: number,
  region = { x: 0, y: 0, w: 1, h: 1 }
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(outWidth));
  canvas.height = Math.max(1, Math.round(outHeight));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ScannerImageError('Your browser could not process this photo');
  ctx.imageSmoothingQuality = 'high';

  // Map the region of the rotated photo onto the canvas, then undo the
  // rotation so drawImage reads straight from the original's pixels
  const { width: rw, height: rh } = rotatedSize(photo, rotation);
  ctx.scale(canvas.width / (region.w * rw), canvas.height / (region.h * rh));
  ctx.translate(-region.x * rw, -region.y * rh);
  ctx.translate(rw / 2, rh / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(photo.img, -photo.width / 2, -photo.height / 2);
  return canvas;
}

function fit(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// A reduced, rotated copy for showing on screen, as an object URL. The
// caller revokes it when done.
export async function previewUrl(photo: LoadedPhoto, rotation: Rotation): Promise<string> {
  const size = fit(rotatedSize(photo, rotation).width, rotatedSize(photo, rotation).height, PREVIEW_MAX);
  const canvas = drawRotated(photo, rotation, size.width, size.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  canvas.width = canvas.height = 0; // free the canvas memory now (Safari)
  if (!blob) throw new ScannerImageError('Could not show this photo');
  return URL.createObjectURL(blob);
}

// The smaller copy detection runs on. Detection only; never used for crops.
export function detectionPixels(photo: LoadedPhoto, rotation: Rotation): ImageData {
  const size = fit(rotatedSize(photo, rotation).width, rotatedSize(photo, rotation).height, DETECT_MAX);
  const canvas = drawRotated(photo, rotation, size.width, size.height);
  const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return data;
}
