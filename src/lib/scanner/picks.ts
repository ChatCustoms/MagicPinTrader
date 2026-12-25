// Bulk Pin Scanner, "Select several" (P5): the boxes picked by tapping, to
// remove or restore together. Pure functions: every change returns a new set.

import type { EditBox } from './boxes';

// Tapping a box picks it, or unpicks it if it was picked
export function togglePick(picks: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(picks);
  if (!next.delete(id)) next.add(id);
  return next;
}

// The picks that still count: boxes that still exist (undo may have taken
// some away) and are on screen (removed boxes may be hidden)
export function livePicks(boxes: EditBox[], picks: ReadonlySet<string>, hideRemoved: boolean): Set<string> {
  return new Set(boxes.filter((b) => picks.has(b.id) && !(hideRemoved && b.removed)).map((b) => b.id));
}

// How many picked boxes can be removed (still in) and restored (removed)
export function pickCounts(boxes: EditBox[], picks: ReadonlySet<string>) {
  let live = 0, removed = 0;
  for (const b of boxes) {
    if (!picks.has(b.id)) continue;
    if (b.removed) removed++;
    else live++;
  }
  return { live, removed };
}

// Only the picked boxes of one kind: still in (to remove) or removed (to restore)
export function picksOfKind(boxes: EditBox[], picks: ReadonlySet<string>, removed: boolean): Set<string> {
  return new Set(boxes.filter((b) => picks.has(b.id) && b.removed === removed).map((b) => b.id));
}

// Dragging a rectangle in Select several picks every box whose centre is
// inside it (a box only grazed by the rectangle isn't picked). Hidden
// removed boxes are left out.
export function boxesInRect(
  boxes: EditBox[], rect: { x: number; y: number; w: number; h: number }, hideRemoved: boolean,
): string[] {
  return boxes
    .filter((b) => !(hideRemoved && b.removed))
    .filter((b) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
    })
    .map((b) => b.id);
}

// Adds boxes to the picks (a rectangle adds to what was already picked)
export function addPicks(picks: ReadonlySet<string>, ids: string[]): Set<string> {
  return new Set([...picks, ...ids]);
}
