// Bulk Pin Scanner: the boxes being edited, the photo's rotation, and the
// undo history. Each undo step keeps the boxes AND the rotation they belong
// to, so undoing a rotation turns the photo back together with its boxes.
// Pure functions: every change returns a new state.

import type { Rotation } from './types';
import { rotateBoxes, type EditBox } from './boxes';

export const MAX_UNDO = 50;

export interface Snapshot {
  boxes: EditBox[];
  rotation: Rotation;
}

export interface EditState extends Snapshot {
  history: Snapshot[]; // oldest first; the last one is what Undo returns to
}

export const emptyEdit = (rotation: Rotation = 0): EditState => ({ boxes: [], rotation, history: [] });

// Saves the current boxes and rotation as an undo step (before a change)
export function saveStep(s: EditState): EditState {
  const step: Snapshot = { boxes: s.boxes, rotation: s.rotation };
  return { ...s, history: [...s.history.slice(-(MAX_UNDO - 1)), step] };
}

// A complete change of the boxes: one undo step
export function commitBoxes(s: EditState, boxes: EditBox[]): EditState {
  return { ...saveStep(s), boxes };
}

// Drops the newest undo step without applying it (a drag that was cancelled
// after it had saved its step)
export function dropStep(s: EditState): EditState {
  return { ...s, history: s.history.slice(0, -1) };
}

// Turns the photo; the boxes turn with it, as one undo step when there are
// boxes to keep in line with the photo
export function rotateEdit(s: EditState, by: 90 | -90): EditState {
  const rotation = (((s.rotation + by + 360) % 360) as Rotation);
  if (s.boxes.length === 0) return { ...s, rotation };
  return { ...saveStep(s), boxes: rotateBoxes(s.boxes, by), rotation };
}

// Back one step: the boxes and the rotation they were drawn on
export function undoEdit(s: EditState): EditState {
  const last = s.history[s.history.length - 1];
  if (!last) return s;
  return { boxes: last.boxes, rotation: last.rotation, history: s.history.slice(0, -1) };
}
