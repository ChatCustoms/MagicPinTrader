// Bulk Pin Scanner: the boxes being edited, the photo's rotation, and the
// undo and redo history. Each step keeps the boxes AND the rotation they
// belong to, so undoing a rotation turns the photo back together with its
// boxes. Pure functions: every change returns a new state.

import type { Rotation } from './types';
import { moveBox, rotateBoxes, type EditBox } from './boxes';

export const MAX_UNDO = 50;

export interface Snapshot {
  boxes: EditBox[];
  rotation: Rotation;
}

export interface EditState extends Snapshot {
  history: Snapshot[]; // oldest first; the last one is what Undo returns to
  future: Snapshot[]; // undone steps, newest last; the last one is what Redo brings back
  // The box being nudged with the arrow keys: further nudges of it join the
  // same undo step until the key is released or anything else changes
  nudging?: string;
}

export const emptyEdit = (rotation: Rotation = 0): EditState => ({ boxes: [], rotation, history: [], future: [] });

const snap = (s: Snapshot): Snapshot => ({ boxes: s.boxes, rotation: s.rotation });
const keep = (list: Snapshot[], step: Snapshot) => [...list.slice(-(MAX_UNDO - 1)), step];

// Saves the current boxes and rotation as an undo step (before a change).
// A new change can't be redone over, so it clears the redo steps.
export function saveStep(s: EditState): EditState {
  return { ...s, history: keep(s.history, snap(s)), future: [], nudging: undefined };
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
  if (s.boxes.length === 0) return { ...s, rotation, future: [], nudging: undefined };
  return { ...saveStep(s), boxes: rotateBoxes(s.boxes, by), rotation };
}

// Back one step: the boxes and the rotation they were drawn on. What was
// undone can be redone.
export function undoEdit(s: EditState): EditState {
  const last = s.history[s.history.length - 1];
  if (!last) return s;
  return { ...snap(last), history: s.history.slice(0, -1), future: [...s.future, snap(s)] };
}

// Forward one undone step
export function redoEdit(s: EditState): EditState {
  const next = s.future[s.future.length - 1];
  if (!next) return s;
  return { ...snap(next), history: keep(s.history, snap(s)), future: s.future.slice(0, -1) };
}

// Moves one box with the arrow keys. The first nudge saves an undo step;
// more nudges of the same box join it, so holding an arrow key down is
// one step, not fifty.
export function nudgeEdit(s: EditState, id: string, dx: number, dy: number): EditState {
  const base = s.nudging === id ? s : saveStep(s);
  return { ...base, boxes: moveBox(base.boxes, id, dx, dy), nudging: id };
}

// The arrow key was released: the next nudge starts a new undo step
export function endNudge(s: EditState): EditState {
  return s.nudging === undefined ? s : { ...s, nudging: undefined };
}

// After undo or redo, keep the selected box selected if it still exists
export function keepSelection(boxes: EditBox[], id: string | null): string | null {
  return id && boxes.some((b) => b.id === id) ? id : null;
}

// How far one arrow-key press moves a box, as a fraction of the photo
export const NUDGE = 0.005;
export const NUDGE_BIG = 0.025; // with Shift
