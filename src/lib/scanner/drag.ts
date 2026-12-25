// Bulk Pin Scanner: dragging a box (move) or one of its handles (resize).
//
// A press only becomes a drag once the finger or mouse has travelled
// DRAG_THRESHOLD_PX, so a tap (which always wobbles a little) never moves a
// box and never saves an undo step. The undo step is saved at that moment
// (`begin`), once per drag. Pure functions; the editor keeps the state.

import { moveBox, resizeBox, type EditBox, type Handle } from './boxes';

export const DRAG_THRESHOLD_PX = 6;

export interface DragState {
  pointerId: number;
  startX: number; // screen pixels where the press started
  startY: number;
  startBoxes: EditBox[];
  id: string;
  corner: Handle | null; // corner or edge being dragged; null: moving the whole box
  began: boolean; // passed the threshold: the box is being changed
}

export function pressBox(
  pointerId: number, x: number, y: number, startBoxes: EditBox[], id: string, corner: Handle | null
): DragState {
  return { pointerId, startX: x, startY: y, startBoxes, id, corner, began: false };
}

export interface DragStep {
  state: DragState;
  begin: boolean; // true once, when the drag starts: save the undo step now
  boxes: EditBox[] | null; // the changed boxes, or null while still a tap
}

// width/height: the photo's size on screen, to turn pixels into fractions
export function dragTo(d: DragState, x: number, y: number, width: number, height: number): DragStep {
  const dxPx = x - d.startX, dyPx = y - d.startY;
  if (!d.began && Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD_PX) return { state: d, begin: false, boxes: null };
  const dx = dxPx / width, dy = dyPx / height;
  // Always from the starting position, so rounding never builds up
  const boxes = d.corner ? resizeBox(d.startBoxes, d.id, d.corner, dx, dy) : moveBox(d.startBoxes, d.id, dx, dy);
  return { state: { ...d, began: true }, begin: !d.began, boxes };
}

// A second finger (pinch) cancels the drag: put the box back where it was
// and drop the undo step the drag saved. Nothing to undo if it never began.
export function cancelDrag(d: DragState | null): { restore: EditBox[] | null; dropStep: boolean } {
  if (!d || !d.began) return { restore: null, dropStep: false };
  return { restore: d.startBoxes, dropStep: true };
}

// ---- Drawing a new box (add mode, Phase 5 P4) -------------------------------
// A drag on the photo draws a box from corner to corner. Like moving, it
// only starts past DRAG_THRESHOLD_PX, so a tap still drops a typical-size
// box where it lands. The box being drawn is only a preview until release.

export interface DrawState {
  pointerId: number;
  startX: number; // screen pixels where the press started
  startY: number;
  fx: number; // the same point as a fraction of the photo
  fy: number;
  began: boolean;
}

export interface FracRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function pressDraw(pointerId: number, x: number, y: number, fx: number, fy: number): DrawState {
  return { pointerId, startX: x, startY: y, fx, fy, began: false };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// width/height: the photo's size on screen. rect: the box drawn so far
// (inside the photo), or null while it is still a tap.
export function drawTo(d: DrawState, x: number, y: number, width: number, height: number): { state: DrawState; rect: FracRect | null } {
  const dxPx = x - d.startX, dyPx = y - d.startY;
  if (!d.began && Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD_PX) return { state: d, rect: null };
  const ex = clamp01(d.fx + dxPx / width), ey = clamp01(d.fy + dyPx / height);
  const sx = clamp01(d.fx), sy = clamp01(d.fy);
  const rect = { x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.abs(ex - sx), h: Math.abs(ey - sy) };
  return { state: { ...d, began: true }, rect };
}

// How many boxes were added since add mode began (`before`: the box ids
// then). Counted from the boxes themselves, so undo and redo keep it right.
export function addedSince(boxes: EditBox[], before: ReadonlySet<string>): number {
  return boxes.filter((b) => !b.removed && !before.has(b.id)).length;
}
