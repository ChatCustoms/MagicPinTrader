// How large to show a pin photo. A small photo (for example a tracker image
// of ~150 px) stretched to fill a large box looks blocky, so a photo is never
// shown at more than MAX_UPSCALE times its own size (CSS pixels); it sits
// centred in the box instead. Large photos fill the box as before.

export const MAX_UPSCALE = 1.5;

// natural: the photo's own size in pixels (0 or less while unknown)
export function photoDisplayCap(naturalW: number, naturalH: number): { maxWidth: number; maxHeight: number } | null {
  if (!(naturalW > 0 && naturalH > 0)) return null;
  return { maxWidth: Math.round(naturalW * MAX_UPSCALE), maxHeight: Math.round(naturalH * MAX_UPSCALE) };
}
