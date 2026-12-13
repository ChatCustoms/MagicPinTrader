// Bulk Pin Scanner crops: each box becomes its own image, cut from the
// original full-resolution photo (never from the reduced copies).
//
// Padding is added on every side so edges detection missed (silver
// outlines, parts the same colour as the board) are kept. It is a share of
// the box's longer side, so small and large pins get proportionate room,
// and it is clipped at the photo's edges.

import { drawRotated, rotatedSize, type LoadedPhoto } from './image';
import type { Rotation } from './types';

export const DEFAULT_CROP_PADDING = 0.08; // 8% of the box's longer side
const JPEG_QUALITY = 0.92;

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

// The box grown by `padding` on all sides, kept inside the photo.
// Box and result are fractions (0..1) of the rotated photo; width/height
// are the rotated photo's pixel size, so padding is equal in pixels on all
// sides even though the photo isn't square.
export function paddedRegion(
  box: Region,
  width: number,
  height: number,
  padding = DEFAULT_CROP_PADDING
): Region {
  const padPx = Math.max(box.w * width, box.h * height) * Math.max(0, padding);
  const left = Math.max(0, box.x * width - padPx);
  const top = Math.max(0, box.y * height - padPx);
  const right = Math.min(width, (box.x + box.w) * width + padPx);
  const bottom = Math.min(height, (box.y + box.h) * height + padPx);
  return { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height };
}

export interface CropImage {
  blob: Blob; // JPEG, full resolution of the original photo
  width: number;
  height: number;
}

// One pin's image as a JPEG at the original's full resolution. `turn`
// rotates just this pin's image (for a pin pinned on sideways).
export async function cropBox(
  photo: LoadedPhoto,
  rotation: Rotation,
  box: Region,
  padding = DEFAULT_CROP_PADDING,
  turn: Rotation = 0
): Promise<CropImage> {
  const { width, height } = rotatedSize(photo, rotation);
  const region = paddedRegion(box, width, height, padding);
  const cut = drawRotated(photo, rotation, region.w * width, region.h * height, region);
  let out = cut;
  if (turn !== 0) {
    out = document.createElement('canvas');
    const sideways = turn % 180 !== 0;
    out.width = sideways ? cut.height : cut.width;
    out.height = sideways ? cut.width : cut.height;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('Your browser could not process this photo');
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate((turn * Math.PI) / 180);
    ctx.drawImage(cut, -cut.width / 2, -cut.height / 2);
  }
  try {
    const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error('Could not create the pin image');
    return { blob, width: out.width, height: out.height };
  } finally {
    // Free canvas memory now (Safari keeps it until garbage collection)
    cut.width = cut.height = 0;
    out.width = out.height = 0;
  }
}

// How much detail a pin image has, by its size in pixels (shorter side).
// Photo matching looks at 224px, and catalog photos are stored up to
// 1024px, so under ~160px a pin is noticeably soft.
export type Detail = 'low' | 'fair' | 'good';
export function detailOf(width: number, height: number): Detail {
  const side = Math.min(width, height);
  if (side < 160) return 'low';
  if (side < 300) return 'fair';
  return 'good';
}
