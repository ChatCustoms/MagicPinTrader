// Bulk Pin Scanner: the editable list of pin boxes, and the pure functions
// that change it. Coordinates are fractions (0..1) of the rotated photo.
// Every change returns a new list, so undo is just keeping old lists.

import type { DetectedBox } from './types';

export type BoxSource = 'auto' | 'manual';

export interface EditBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  source: BoxSource; // found by detection, or drawn/changed by the user
  flag?: 'large'; // detection wasn't sure: the user should check it
  removed: boolean; // excluded, but kept so it can be restored
}

// Smallest box the user can make: about 1% of the photo each way
export const MIN_SIZE = 0.01;

let counter = 0;
const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`;

export function fromDetected(boxes: DetectedBox[]): EditBox[] {
  return boxes.map((b) => ({ id: newId(), x: b.x, y: b.y, w: b.w, h: b.h, source: 'auto', flag: b.flag, removed: false }));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Keeps a box inside the photo and at least MIN_SIZE
function fit(b: EditBox): EditBox {
  const w = clamp(b.w, MIN_SIZE, 1);
  const h = clamp(b.h, MIN_SIZE, 1);
  return { ...b, w, h, x: clamp(b.x, 0, 1 - w), y: clamp(b.y, 0, 1 - h) };
}

function replace(list: EditBox[], id: string, make: (b: EditBox) => EditBox | EditBox[]): EditBox[] {
  return list.flatMap((b) => (b.id === id ? make(b) : [b]));
}

export function moveBox(list: EditBox[], id: string, dx: number, dy: number): EditBox[] {
  return replace(list, id, (b) => fit({ ...b, x: b.x + dx, y: b.y + dy, source: 'manual', flag: undefined }));
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export type Edge = 'n' | 's' | 'e' | 'w';
export type Handle = Corner | Edge;

// Drags one corner (the opposite corner stays put) or one edge (only that
// side moves, so the box changes size in one direction)
export function resizeBox(list: EditBox[], id: string, handle: Handle, dx: number, dy: number): EditBox[] {
  return replace(list, id, (b) => {
    let left = b.x, top = b.y, right = b.x + b.w, bottom = b.y + b.h;
    if (handle.includes('w')) left = clamp(left + dx, 0, right - MIN_SIZE);
    else if (handle.includes('e')) right = clamp(right + dx, left + MIN_SIZE, 1);
    if (handle.includes('n')) top = clamp(top + dy, 0, bottom - MIN_SIZE);
    else if (handle.includes('s')) bottom = clamp(bottom + dy, top + MIN_SIZE, 1);
    return { ...b, x: left, y: top, w: right - left, h: bottom - top, source: 'manual', flag: undefined };
  });
}

// A new box drawn by the user from corner to corner (at least MIN_SIZE)
export function addRect(list: EditBox[], x: number, y: number, w: number, h: number): { list: EditBox[]; id: string } {
  return addBox(list, x + w / 2, y + h / 2, w, h);
}

// A new box of the given size, centred where the user tapped
export function addBox(list: EditBox[], cx: number, cy: number, w: number, h: number): { list: EditBox[]; id: string } {
  const id = newId();
  const box = fit({ id, x: cx - w / 2, y: cy - h / 2, w, h, source: 'manual', removed: false });
  return { list: [...list, box], id };
}

export function setRemoved(list: EditBox[], id: string, removed: boolean): EditBox[] {
  return replace(list, id, (b) => ({ ...b, removed }));
}

// "Looks right": clears detection's uncertainty flag
export function confirmBox(list: EditBox[], id: string): EditBox[] {
  return replace(list, id, (b) => ({ ...b, flag: undefined }));
}

// Two pins detected as one: cut the box in half across its longer side.
// Returns the id of the first half, so it can stay selected.
export function splitBox(list: EditBox[], id: string): { list: EditBox[]; id: string } {
  const first = newId();
  const next = replace(list, id, (b) => {
    const common = { source: 'manual' as const, removed: false };
    if (b.w >= b.h) {
      return [
        { ...common, id: first, x: b.x, y: b.y, w: b.w / 2, h: b.h },
        { ...common, id: newId(), x: b.x + b.w / 2, y: b.y, w: b.w / 2, h: b.h },
      ];
    }
    return [
      { ...common, id: first, x: b.x, y: b.y, w: b.w, h: b.h / 2 },
      { ...common, id: newId(), x: b.x, y: b.y + b.h / 2, w: b.w, h: b.h / 2 },
    ];
  });
  return { list: next, id: first };
}

// One pin detected as two: replace both with one box around both
export function mergeBoxes(list: EditBox[], keepId: string, otherId: string): EditBox[] {
  const a = list.find((b) => b.id === keepId);
  const o = list.find((b) => b.id === otherId);
  if (!a || !o || a.id === o.id) return list;
  const left = Math.min(a.x, o.x), top = Math.min(a.y, o.y);
  const right = Math.max(a.x + a.w, o.x + o.w), bottom = Math.max(a.y + a.h, o.y + o.h);
  return list
    .filter((b) => b.id !== otherId)
    .map((b) => (b.id === keepId
      ? { ...b, x: left, y: top, w: right - left, h: bottom - top, source: 'manual', flag: undefined, removed: false }
      : b));
}

// Size for a newly added box: the median of the current boxes (pins on one
// board are usually alike), or 12% of the photo when there are none
export function typicalSize(list: EditBox[]): { w: number; h: number } {
  const live = list.filter((b) => !b.removed);
  if (live.length === 0) return { w: 0.12, h: 0.12 };
  const mid = (v: number[]) => v.sort((p, q) => p - q)[Math.floor(v.length / 2)];
  return { w: mid(live.map((b) => b.w)), h: mid(live.map((b) => b.h)) };
}

// Stacking order for drawing (1 = bottom): removed boxes lowest, then live
// boxes from largest to smallest, so a small box inside a big one (often
// several pins found as one) is on top and can still be tapped, and removed
// boxes never cover live ones. Ties keep list order. The list itself, and
// with it the box numbers and keyboard order, is not changed.
export function stackOrder(list: EditBox[]): Map<string, number> {
  const order = list
    .map((b, i) => ({ b, i }))
    .sort((p, q) =>
      Number(q.b.removed) - Number(p.b.removed) || q.b.w * q.b.h - p.b.w * p.b.h || p.i - q.i);
  return new Map(order.map((o, rank) => [o.b.id, rank + 1]));
}

export function summarize(list: EditBox[]) {
  const live = list.filter((b) => !b.removed);
  return {
    pins: live.length,
    removed: list.length - live.length,
    added: live.filter((b) => b.source === 'manual').length,
    toCheck: live.filter((b) => b.flag).length,
  };
}

// Turning the photo turns the boxes with it, so edits survive a rotation.
// by: 90 = clockwise, -90 = anticlockwise
export function rotateBoxes(list: EditBox[], by: 90 | -90): EditBox[] {
  return list.map((b) =>
    by === 90
      ? { ...b, x: 1 - (b.y + b.h), y: b.x, w: b.h, h: b.w }
      : { ...b, x: b.y, y: 1 - (b.x + b.w), w: b.h, h: b.w }
  );
}

// Removes (or restores) several boxes at once: one change, so one undo step
export function setRemovedMany(list: EditBox[], ids: ReadonlySet<string>, removed: boolean): EditBox[] {
  return list.map((b) => (ids.has(b.id) && b.removed !== removed ? { ...b, removed } : b));
}
