// Bulk Pin Scanner: on-screen layout for touch editing (Phase 5, P3).
// Pure functions on screen pixels; the box editor measures and draws.

// Smallest comfortable touch target (Apple and Google both suggest ~44 px)
export const TOUCH_PX = 44;
// Space around the photo, so handles on boxes at its edge aren't cut off
export const PHOTO_PAD_PX = 24;

export interface HandleLayout {
  // Corner touch areas sit outside the box instead of centred on its
  // corners, so they don't cover a small box (which must stay draggable)
  outside: boolean;
  edgesTopBottom: boolean; // show the top and bottom edge handles
  edgesLeftRight: boolean; // show the left and right edge handles
}

// wPx, hPx: the selected box's size on screen
export function handleLayout(wPx: number, hPx: number): HandleLayout {
  // Centred corner areas reach TOUCH_PX/2 into the box from each corner;
  // below 2 x TOUCH_PX they would cover all of it
  const outside = Math.min(wPx, hPx) < 2 * TOUCH_PX;
  // An edge handle needs room between the two corner areas on its side,
  // with some to spare so the box is still easy to grab
  return {
    outside,
    edgesTopBottom: !outside && wPx >= 3 * TOUCH_PX,
    edgesLeftRight: !outside && hPx >= 3 * TOUCH_PX,
  };
}

// A selected box this big on screen would take every one-finger touch and
// stop the photo from panning, so on touch screens it pans instead and is
// moved by its move grip. view: the visible part of the photo area.
export const LARGE_SHARE = 0.35;
export function isLargeOnScreen(wPx: number, hPx: number, viewW: number, viewH: number): boolean {
  if (viewW <= 0 || viewH <= 0) return false;
  return wPx * hPx >= LARGE_SHARE * viewW * viewH;
}

export interface PxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Where the action bar for the selected box goes, inside the photo
// (width x height): below the box, clear of its handles; above it when
// there is no room below; inside its top when there is room for neither.
// Never past the photo's left or right side.
export function actionBarPosition(
  box: PxRect, photoW: number, photoH: number, barW: number, barH: number, gap: number
): { left: number; top: number } {
  const left = Math.min(Math.max(box.left, 0), Math.max(0, photoW - barW));
  const below = box.top + box.height + gap;
  const above = box.top - gap - barH;
  let top: number;
  if (below + barH <= photoH) top = below;
  else if (above >= 0) top = above;
  else top = Math.min(Math.max(box.top + 4, 0), Math.max(0, photoH - barH));
  return { left, top };
}

// The space the handles take outside the box, so the bar never covers them
export const barGap = (layout: HandleLayout) => (layout.outside ? TOUCH_PX : TOUCH_PX / 2) + 4;

// Pinch zoom keeps the photo point between the fingers in place. With the
// padding around the photo, only the photo itself scales.
// scroll: the scroll offset; mid: the fingers' midpoint within the photo
// area; both in screen pixels. Returns the point in zoom-1 photo pixels.
export function pinchAnchor(scroll: number, mid: number, zoom: number, pad = PHOTO_PAD_PX): number {
  return (scroll + mid - pad) / zoom;
}

// The scroll offset that puts that point back under the fingers at newZoom
export function pinchScroll(point: number, newZoom: number, mid: number, pad = PHOTO_PAD_PX): number {
  return point * newZoom + pad - mid;
}
