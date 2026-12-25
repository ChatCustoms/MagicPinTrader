// Small pin photos aren't blown up past MAX_UPSCALE x their own size
import { describe, expect, it } from 'vitest';
import { MAX_UPSCALE, photoDisplayCap } from '@/lib/photo-size';

describe('photoDisplayCap', () => {
  it('caps a small tracker photo at MAX_UPSCALE times its size', () => {
    expect(photoDisplayCap(122, 111)).toEqual({ maxWidth: Math.round(122 * MAX_UPSCALE), maxHeight: Math.round(111 * MAX_UPSCALE) });
  });
  it('leaves a large photo free to fill its box', () => {
    const cap = photoDisplayCap(1600, 1200)!;
    expect(cap.maxWidth).toBeGreaterThan(1000); // bigger than any box it is shown in
  });
  it('has no cap until the photo has loaded', () => {
    expect(photoDisplayCap(0, 0)).toBeNull();
    expect(photoDisplayCap(NaN, 100)).toBeNull();
  });
});
