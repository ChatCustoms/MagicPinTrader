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
