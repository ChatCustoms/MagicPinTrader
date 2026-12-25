// Bulk Pin Scanner box editor (Phase 5, P1): regression tests for the four
// editor bugs. Pure logic only: the editor component calls these functions.
import { describe, expect, it } from 'vitest';
import {
  addRect, fromDetected, MIN_SIZE, resizeBox, rotateBoxes, setRemoved, setRemovedMany, stackOrder, summarize, type EditBox,
} from '@/lib/scanner/boxes';
import { addPicks, boxesInRect, livePicks, pickCounts, picksOfKind, togglePick } from '@/lib/scanner/picks';
import { addedSince, cancelDrag, drawTo, dragTo, DRAG_THRESHOLD_PX, pressBox, pressDraw } from '@/lib/scanner/drag';
import {
  commitBoxes, dropStep, emptyEdit, endNudge, keepSelection, MAX_UNDO, nudgeEdit, NUDGE, NUDGE_BIG, redoEdit, rotateEdit,
  saveStep, undoEdit, type EditState,
} from '@/lib/scanner/history';
import {
  actionBarPosition, barGap, handleLayout, isLargeOnScreen, PHOTO_PAD_PX, pinchAnchor, pinchScroll, TOUCH_PX,
} from '@/lib/scanner/touch-layout';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, score: 1 });
const detected = () => fromDetected([box(0.1, 0.1, 0.2, 0.2), box(0.5, 0.5, 0.1, 0.1)]);

// The photo on screen is 1000 x 500 px in these tests
const W = 1000, H = 500;

// Plays a drag the way the editor does: press, moves, release. Returns the
// edit state after it and whether the drag began.
function playDrag(start: EditState, id: string, moves: [number, number][]) {
  let s = start;
  let d = pressBox(1, 100, 100, s.boxes, id, null);
  for (const [x, y] of moves) {
    const step = dragTo(d, x, y, W, H);
    d = step.state;
    if (step.begin) s = saveStep(s);
    if (step.boxes) s = { ...s, boxes: step.boxes };
  }
  return { s, d };
}

describe('bug 1: a tap neither moves a box nor saves an undo step', () => {
  it('a press with no movement changes nothing', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const { s, d } = playDrag(start, start.boxes[0].id, []);
    expect(d.began).toBe(false);
    expect(s.history).toHaveLength(start.history.length);
    expect(s.boxes).toBe(start.boxes);
  });

  it('a tap that wobbles under the threshold changes nothing', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const wobble = DRAG_THRESHOLD_PX - 1;
    const { s, d } = playDrag(start, start.boxes[0].id, [[100 + wobble, 100], [100, 100 + wobble], [103, 103]]);
    expect(d.began).toBe(false);
    expect(s.history).toHaveLength(start.history.length);
    expect(s.boxes[0]).toEqual(start.boxes[0]);
  });

  it('a real drag saves exactly one undo step and moves the box', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const id = start.boxes[0].id;
    const { s, d } = playDrag(start, id, [[110, 100], [150, 100], [200, 150]]);
    expect(d.began).toBe(true);
    expect(s.history).toHaveLength(start.history.length + 1);
    const moved = s.boxes.find((b) => b.id === id)!;
    expect(moved.x).toBeCloseTo(0.1 + 100 / W);
    expect(moved.y).toBeCloseTo(0.1 + 50 / H);
    // Undo returns to where the box was before the drag
    expect(undoEdit(s).boxes).toEqual(start.boxes);
  });

  it('resizing by a corner also waits for the threshold', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const d = pressBox(1, 100, 100, start.boxes, start.boxes[0].id, 'se');
    expect(dragTo(d, 102, 102, W, H).boxes).toBeNull();
    const step = dragTo(d, 200, 150, W, H);
    expect(step.begin).toBe(true);
    expect(step.boxes![0].w).toBeCloseTo(0.2 + 100 / W);
  });
});

describe('bug 2: undo restores the rotation together with the boxes', () => {
  it('undoing a rotation turns the photo back with its boxes', () => {
    const detectedAt0 = commitBoxes(emptyEdit(), detected());
    const turned = rotateEdit(detectedAt0, 90);
    expect(turned.rotation).toBe(90);
    expect(turned.boxes).toEqual(rotateBoxes(detectedAt0.boxes, 90));
    const back = undoEdit(turned);
    expect(back.rotation).toBe(0);
    expect(back.boxes).toEqual(detectedAt0.boxes);
  });

  it('rotate, find pins again, undo, undo', () => {
    const first = commitBoxes(emptyEdit(), detected()); // found at 0°
    const turned = rotateEdit(first, -90); // 270°, old boxes turned
    const foundAgain = commitBoxes(turned, fromDetected([box(0.3, 0.3, 0.1, 0.1)])); // found at 270°
    const undo1 = undoEdit(foundAgain);
    expect(undo1.rotation).toBe(270);
    expect(undo1.boxes).toEqual(turned.boxes);
    const undo2 = undoEdit(undo1);
    expect(undo2.rotation).toBe(0);
    expect(undo2.boxes).toEqual(first.boxes);
  });

  it('edits after a rotation undo back to the rotated photo, not the old one', () => {
    const first = commitBoxes(emptyEdit(), detected());
    const turned = rotateEdit(first, 90);
    const removed = commitBoxes(turned, setRemoved(turned.boxes, turned.boxes[0].id, true));
    const back = undoEdit(removed);
    expect(back.rotation).toBe(90);
    expect(back.boxes).toEqual(turned.boxes);
  });

  it('rotating with no boxes saves no undo step (nothing to keep in line)', () => {
    const s = rotateEdit(emptyEdit(), 90);
    expect(s.rotation).toBe(90);
    expect(s.history).toHaveLength(0);
    // Four quarter turns come back to 0
    expect(rotateEdit(rotateEdit(rotateEdit(s, 90), 90), 90).rotation).toBe(0);
  });

  it('keeps at most 50 undo steps, dropping the oldest', () => {
    let s = emptyEdit();
    for (let i = 0; i < MAX_UNDO + 10; i++) s = commitBoxes(s, fromDetected([box(i / 100, 0, 0.05, 0.05)]));
    expect(MAX_UNDO).toBe(50);
    expect(s.history).toHaveLength(MAX_UNDO);
    // 60 changes saved 60 steps; the oldest 10 were dropped, so the oldest
    // kept step is the state before change 10, i.e. after change 9
    expect(s.history[0].boxes[0].x).toBeCloseTo(9 / 100);
  });

  it('undo with no history changes nothing', () => {
    const s = emptyEdit(180);
    expect(undoEdit(s)).toBe(s);
  });
});

describe('bug 3: a pinch cancels an unfinished drag cleanly', () => {
  it('puts the box back and drops the step the drag saved', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const id = start.boxes[0].id;
    const { s: during, d } = playDrag(start, id, [[160, 130]]); // first finger moved the box
    expect(during.boxes).not.toEqual(start.boxes);
    const cancel = cancelDrag(d); // second finger lands
    expect(cancel.dropStep).toBe(true);
    let after = { ...during, boxes: cancel.restore! };
    after = dropStep(after);
    expect(after.boxes).toEqual(start.boxes);
    expect(after.history).toEqual(start.history);
  });

  it('a pinch before the drag began has nothing to undo', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const { d } = playDrag(start, start.boxes[0].id, [[102, 101]]);
    expect(cancelDrag(d)).toEqual({ restore: null, dropStep: false });
    expect(cancelDrag(null)).toEqual({ restore: null, dropStep: false });
  });
});

describe('bug 4: smaller live boxes above bigger ones, removed boxes lowest', () => {
  const make = (id: string, w: number, removed = false): EditBox =>
    ({ id, x: 0, y: 0, w, h: w, source: 'auto', removed });

  it('a small box inside a big one is on top, whatever the list order', () => {
    const big = make('big', 0.5), small = make('small', 0.1);
    for (const list of [[big, small], [small, big]]) {
      const z = stackOrder(list);
      expect(z.get('small')!).toBeGreaterThan(z.get('big')!);
    }
  });

  it('removed boxes sit under every live box, even small removed ones', () => {
    const z = stackOrder([make('live-big', 0.6), make('removed-small', 0.05, true), make('live-small', 0.1)]);
    expect(z.get('removed-small')!).toBeLessThan(z.get('live-big')!);
    expect(z.get('removed-small')!).toBeLessThan(z.get('live-small')!);
    expect(z.get('live-small')!).toBeGreaterThan(z.get('live-big')!);
  });

  it('equal sizes keep list order, ranks are 1..n, and the list is not reordered', () => {
    const list = [make('a', 0.2), make('b', 0.2), make('c', 0.3)];
    const z = stackOrder(list);
    expect(z.get('b')!).toBeGreaterThan(z.get('a')!);
    expect([...z.values()].sort()).toEqual([1, 2, 3]);
    expect(list.map((b) => b.id)).toEqual(['a', 'b', 'c']);
  });
});

// ---- Phase 5, P2: redo, arrow-key nudging, keeping the selection ----------

describe('P2: redo', () => {
  it('redo brings back what undo took away, boxes and rotation together', () => {
    const found = commitBoxes(emptyEdit(), detected());
    const turned = rotateEdit(found, 90);
    const back = undoEdit(turned);
    expect(back.rotation).toBe(0);
    expect(back.future).toHaveLength(1);
    const again = redoEdit(back);
    expect(again.rotation).toBe(90);
    expect(again.boxes).toEqual(turned.boxes);
    expect(again.history).toEqual(turned.history);
    expect(again.future).toHaveLength(0);
  });

  it('undo, undo, redo, redo walks back and forward through the same steps', () => {
    const a = commitBoxes(emptyEdit(), detected());
    const b = commitBoxes(a, setRemoved(a.boxes, a.boxes[0].id, true));
    const c = commitBoxes(b, setRemoved(b.boxes, b.boxes[1].id, true));
    const back2 = undoEdit(undoEdit(c));
    expect(back2.boxes).toEqual(a.boxes);
    const fwd2 = redoEdit(redoEdit(back2));
    expect(fwd2.boxes).toEqual(c.boxes);
    expect(fwd2.history.map((h) => h.boxes)).toEqual(c.history.map((h) => h.boxes));
  });

  it('a new change after undo clears redo', () => {
    const a = commitBoxes(emptyEdit(), detected());
    const b = commitBoxes(a, setRemoved(a.boxes, a.boxes[0].id, true));
    const back = undoEdit(b);
    expect(back.future).toHaveLength(1);
    expect(commitBoxes(back, setRemoved(back.boxes, back.boxes[1].id, true)).future).toHaveLength(0);
    expect(rotateEdit(back, 90).future).toHaveLength(0);
    expect(rotateEdit({ ...back, boxes: [] }, 90).future).toHaveLength(0);
    // a drag that begins saves a step, which also clears redo
    const { s } = playDrag(back, back.boxes[0].id, [[150, 100]]);
    expect(s.future).toHaveLength(0);
  });

  it('redo with nothing undone changes nothing', () => {
    const a = commitBoxes(emptyEdit(), detected());
    expect(redoEdit(a)).toBe(a);
  });

  it('rotate, find pins again, undo, undo, redo, redo ends where it started', () => {
    const found = commitBoxes(emptyEdit(), detected());
    const turned = rotateEdit(found, -90);
    const refound = commitBoxes(turned, fromDetected([box(0.3, 0.3, 0.2, 0.2)]));
    const back = undoEdit(undoEdit(refound));
    expect(back.rotation).toBe(0);
    expect(back.boxes).toEqual(found.boxes);
    const fwd = redoEdit(redoEdit(back));
    expect(fwd.rotation).toBe(270);
    expect(fwd.boxes).toEqual(refound.boxes);
  });

  it('the 50-step limit still holds when redoing', () => {
    let s = commitBoxes(emptyEdit(), detected());
    for (let i = 0; i < 60; i++) s = commitBoxes(s, setRemoved(s.boxes, s.boxes[0].id, i % 2 === 0));
    expect(s.history).toHaveLength(MAX_UNDO);
    s = undoEdit(undoEdit(s));
    expect(s.history).toHaveLength(MAX_UNDO - 2);
    s = redoEdit(redoEdit(s));
    expect(s.history).toHaveLength(MAX_UNDO);
    expect(s.future).toHaveLength(0);
  });
});

describe('P2: arrow keys nudge the selected box', () => {
  it('one press moves the box and saves one undo step', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const id = start.boxes[0].id;
    const s = nudgeEdit(start, id, NUDGE, 0);
    expect(s.boxes[0].x).toBeCloseTo(start.boxes[0].x + NUDGE);
    expect(s.boxes[0].y).toBeCloseTo(start.boxes[0].y);
    expect(s.boxes[0].source).toBe('manual');
    expect(s.history).toHaveLength(start.history.length + 1);
    expect(s.boxes[1]).toEqual(start.boxes[1]);
  });

  it('holding an arrow key is one undo step; releasing it starts a new one', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const id = start.boxes[0].id;
    let s = start;
    for (let i = 0; i < 20; i++) s = nudgeEdit(s, id, 0, NUDGE);
    expect(s.history).toHaveLength(start.history.length + 1);
    expect(s.boxes[0].y).toBeCloseTo(start.boxes[0].y + 20 * NUDGE);
    expect(undoEdit(s).boxes).toEqual(start.boxes);
    s = nudgeEdit(endNudge(s), id, NUDGE_BIG, 0);
    expect(s.history).toHaveLength(start.history.length + 2);
  });

  it('nudging another box, or any other change, starts a new step', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const [a, b] = start.boxes.map((x) => x.id);
    let s = nudgeEdit(start, a, NUDGE, 0);
    s = nudgeEdit(s, b, NUDGE, 0);
    expect(s.history).toHaveLength(start.history.length + 2);
    s = commitBoxes(s, setRemoved(s.boxes, a, true));
    expect(s.nudging).toBeUndefined();
    s = nudgeEdit(s, b, NUDGE, 0);
    expect(s.history).toHaveLength(start.history.length + 4);
  });

  it('a nudge clears redo and stays inside the photo', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const back = undoEdit(commitBoxes(start, setRemoved(start.boxes, start.boxes[1].id, true)));
    const id = back.boxes[0].id;
    let s = nudgeEdit(back, id, -NUDGE_BIG, 0);
    expect(s.future).toHaveLength(0);
    for (let i = 0; i < 20; i++) s = nudgeEdit(s, id, -NUDGE_BIG, -NUDGE_BIG);
    expect(s.boxes[0].x).toBe(0);
    expect(s.boxes[0].y).toBe(0);
  });
});

describe('P2: undo and redo keep the selection when they can', () => {
  it('keeps a box that still exists, drops one that is gone', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const id = start.boxes[0].id;
    expect(keepSelection(start.boxes, id)).toBe(id);
    expect(keepSelection(start.boxes, null)).toBeNull();
    // undoing the detection removes every box, so nothing stays selected
    expect(keepSelection(undoEdit(start).boxes, id)).toBeNull();
    // a removed box still exists (it can be restored), so it stays selected
    const removed = commitBoxes(start, setRemoved(start.boxes, id, true));
    expect(keepSelection(removed.boxes, id)).toBe(id);
  });
});

// ---- Phase 5, P3: touch layout ------------------------------------------

describe('P3: edge handles resize in one direction only', () => {
  const one = () => fromDetected([box(0.2, 0.2, 0.4, 0.4)]);
  it('each edge moves only its own side', () => {
    const [b] = one();
    const n = resizeBox([b], b.id, 'n', 0.1, 0.05)[0];
    expect(n.x).toBeCloseTo(b.x); // sideways movement ignored
    expect(n.w).toBeCloseTo(b.w);
    expect(n.y).toBeCloseTo(0.25);
    expect(n.y + n.h).toBeCloseTo(0.6);
    const e = resizeBox([b], b.id, 'e', 0.1, 0.3)[0];
    expect(e.y).toBeCloseTo(b.y);
    expect(e.h).toBeCloseTo(b.h);
    expect(e.x).toBeCloseTo(b.x);
    expect(e.w).toBeCloseTo(0.5);
    const s = resizeBox([b], b.id, 's', 0, -0.1)[0];
    expect(s.h).toBeCloseTo(0.3);
    expect(s.y).toBeCloseTo(b.y);
    const w = resizeBox([b], b.id, 'w', -0.5, 0)[0];
    expect(w.x).toBe(0); // stops at the photo's side
    expect(w.x + w.w).toBeCloseTo(0.6);
  });
  it('corners still move two sides, as before', () => {
    const [b] = one();
    const r = resizeBox([b], b.id, 'nw', 0.1, 0.1)[0];
    expect(r.x).toBeCloseTo(0.3);
    expect(r.y).toBeCloseTo(0.3);
    expect(r.x + r.w).toBeCloseTo(0.6);
    expect(r.y + r.h).toBeCloseTo(0.6);
  });
  it('an edge never makes the box smaller than the minimum', () => {
    const [b] = one();
    expect(resizeBox([b], b.id, 'e', -1, 0)[0].w).toBeCloseTo(MIN_SIZE);
  });
  it('an edge drag waits for the drag threshold too', () => {
    const start = commitBoxes(emptyEdit(), one());
    const id = start.boxes[0].id;
    const d = pressBox(1, 100, 100, start.boxes, id, 'e');
    expect(dragTo(d, 103, 100, W, H).boxes).toBeNull();
    const moved = dragTo(d, 200, 150, W, H).boxes![0];
    expect(moved.w).toBeCloseTo(0.5);
    expect(moved.h).toBeCloseTo(0.4);
  });
});

describe('P3: handle layout', () => {
  it('a small box gets its corner handles outside it and no edge handles', () => {
    expect(handleLayout(60, 200)).toEqual({ outside: true, edgesTopBottom: false, edgesLeftRight: false });
    expect(handleLayout(2 * TOUCH_PX - 1, 2 * TOUCH_PX - 1).outside).toBe(true);
  });
  it('a medium box gets centred corner handles; edges only where they fit', () => {
    expect(handleLayout(2 * TOUCH_PX, 2 * TOUCH_PX)).toEqual({ outside: false, edgesTopBottom: false, edgesLeftRight: false });
    expect(handleLayout(3 * TOUCH_PX, 100)).toEqual({ outside: false, edgesTopBottom: true, edgesLeftRight: false });
    expect(handleLayout(100, 3 * TOUCH_PX)).toEqual({ outside: false, edgesTopBottom: false, edgesLeftRight: true });
    expect(handleLayout(300, 300)).toEqual({ outside: false, edgesTopBottom: true, edgesLeftRight: true });
  });
  it('the action bar stays clear of the handles', () => {
    expect(barGap(handleLayout(50, 50))).toBeGreaterThan(TOUCH_PX);
    expect(barGap(handleLayout(200, 200))).toBeGreaterThan(TOUCH_PX / 2);
  });
});

describe('P3: large selected boxes let the photo pan', () => {
  it('a box covering much of the view is large; a normal pin box is not', () => {
    expect(isLargeOnScreen(300, 300, 360, 500)).toBe(true);
    expect(isLargeOnScreen(80, 80, 360, 500)).toBe(false);
    expect(isLargeOnScreen(360, 40, 360, 500)).toBe(false); // a thin strip leaves room to pan
  });
  it('is not large before the view has been measured', () => {
    expect(isLargeOnScreen(300, 300, 0, 0)).toBe(false);
  });
});

describe('P3: the action bar goes next to the selected box', () => {
  const photo = { w: 360, h: 480 };
  it('below the box when there is room, aligned with its left side', () => {
    expect(actionBarPosition({ left: 50, top: 100, width: 80, height: 80 }, photo.w, photo.h, 200, 52, 26))
      .toEqual({ left: 50, top: 206 });
  });
  it('above the box when there is no room below', () => {
    expect(actionBarPosition({ left: 50, top: 380, width: 80, height: 80 }, photo.w, photo.h, 200, 52, 26))
      .toEqual({ left: 50, top: 302 });
  });
  it('inside the top of a box that fills the height', () => {
    expect(actionBarPosition({ left: 0, top: 0, width: 360, height: 480 }, photo.w, photo.h, 200, 52, 26))
      .toEqual({ left: 0, top: 4 });
  });
  it('never past the right side of the photo', () => {
    expect(actionBarPosition({ left: 300, top: 100, width: 50, height: 50 }, photo.w, photo.h, 200, 52, 26).left)
      .toBe(160);
    // a bar wider than the photo starts at its left side
    expect(actionBarPosition({ left: 300, top: 100, width: 50, height: 50 }, 150, photo.h, 200, 52, 26).left).toBe(0);
  });
});

describe('P3: pinch zoom with the padding around the photo', () => {
  it('keeps the photo point between the fingers in place', () => {
    const scroll = 130, mid = 170, zoom = 1.5;
    const point = pinchAnchor(scroll, mid, zoom);
    // where that point is on screen before and after zooming to 3x
    const onScreen = (sc: number, z: number) => point * z + PHOTO_PAD_PX - sc;
    expect(onScreen(scroll, zoom)).toBeCloseTo(mid);
    expect(onScreen(pinchScroll(point, 3, mid), 3)).toBeCloseTo(mid);
  });
  it('with no padding it is the same sum as before P3', () => {
    const scroll = 80, mid = 120, z = 2, nz = 3.5;
    const px = pinchAnchor(scroll, mid, z, 0);
    expect(px).toBeCloseTo((scroll + mid) / z);
    expect(pinchScroll(px, nz, mid, 0)).toBeCloseTo(px * nz - mid);
  });
});

// ---- Phase 5, P4: faster marking of missed pins ---------------------------

describe('P4: drag to draw a box', () => {
  // press at photo point (0.4, 0.4), which is screen (400, 200) here
  const press = () => pressDraw(1, 400, 200, 0.4, 0.4);
  it('a tap draws nothing (the click adds a typical-size box instead)', () => {
    expect(drawTo(press(), 400, 200, W, H).rect).toBeNull();
    expect(drawTo(press(), 403, 203, W, H).rect).toBeNull();
    expect(drawTo(press(), 403, 203, W, H).state.began).toBe(false);
  });
  it('a drag draws from corner to corner, in any direction', () => {
    const down = drawTo(press(), 600, 300, W, H);
    expect(down.state.began).toBe(true);
    expect(down.rect!.x).toBeCloseTo(0.4);
    expect(down.rect!.y).toBeCloseTo(0.4);
    expect(down.rect!.w).toBeCloseTo(0.2);
    expect(down.rect!.h).toBeCloseTo(0.2);
    const up = drawTo(press(), 300, 150, W, H).rect!; // up and to the left
    expect(up.x).toBeCloseTo(0.3);
    expect(up.y).toBeCloseTo(0.3);
    expect(up.w).toBeCloseTo(0.1);
    expect(up.h).toBeCloseTo(0.1);
  });
  it('once begun, moving back near the start keeps drawing (no snap back to a tap)', () => {
    const d = drawTo(press(), 600, 300, W, H).state;
    const back = drawTo(d, 401, 201, W, H);
    expect(back.rect).not.toBeNull();
  });
  it('stays inside the photo when dragged past its edge', () => {
    const r = drawTo(press(), 2000, 2000, W, H).rect!;
    expect(r.x + r.w).toBeCloseTo(1);
    expect(r.y + r.h).toBeCloseTo(1);
    const l = drawTo(press(), -500, -500, W, H).rect!;
    expect(l.x).toBe(0);
    expect(l.y).toBe(0);
  });
  it('the drawn box is added as one manual box, at least the minimum size', () => {
    const start = commitBoxes(emptyEdit(), detected());
    const r = drawTo(press(), 600, 300, W, H).rect!;
    const added = addRect(start.boxes, r.x, r.y, r.w, r.h);
    const s = commitBoxes(start, added.list);
    const b = s.boxes.find((x) => x.id === added.id)!;
    expect(b.x).toBeCloseTo(r.x);
    expect(b.y).toBeCloseTo(r.y);
    expect(b.w).toBeCloseTo(r.w);
    expect(b.source).toBe('manual');
    expect(s.history).toHaveLength(start.history.length + 1);
    // a thin line still makes a usable box
    const thin = addRect([], 0.5, 0.5, 0.2, 0.001);
    expect(thin.list[0].h).toBeCloseTo(MIN_SIZE);
  });
  it('can be drawn on top of an existing box', () => {
    const big = fromDetected([box(0.1, 0.1, 0.8, 0.8)]);
    const added = addRect(big, 0.4, 0.4, 0.1, 0.1);
    expect(added.list).toHaveLength(2);
    expect(added.list[0]).toEqual(big[0]); // the big box is untouched
  });
});

describe('P4: add mode counts what was added', () => {
  it('counts new live boxes since add mode began, and follows undo/redo', () => {
    let s = commitBoxes(emptyEdit(), detected());
    const before = new Set(s.boxes.map((b) => b.id));
    expect(addedSince(s.boxes, before)).toBe(0);
    s = commitBoxes(s, addRect(s.boxes, 0.6, 0.1, 0.1, 0.1).list);
    s = commitBoxes(s, addRect(s.boxes, 0.6, 0.3, 0.1, 0.1).list);
    expect(addedSince(s.boxes, before)).toBe(2);
    s = undoEdit(s);
    expect(addedSince(s.boxes, before)).toBe(1);
    s = redoEdit(s);
    expect(addedSince(s.boxes, before)).toBe(2);
    // removing an added box takes it off the count; removing an old one doesn't change it
    const newest = s.boxes[s.boxes.length - 1].id;
    expect(addedSince(setRemoved(s.boxes, newest, true), before)).toBe(1);
    expect(addedSince(setRemoved(s.boxes, s.boxes[0].id, true), before)).toBe(2);
  });
  it('rotating keeps the count (boxes keep their ids)', () => {
    let s = commitBoxes(emptyEdit(), detected());
    const before = new Set(s.boxes.map((b) => b.id));
    s = commitBoxes(s, addRect(s.boxes, 0.6, 0.1, 0.1, 0.1).list);
    expect(addedSince(rotateEdit(s, 90).boxes, before)).toBe(1);
  });
});

describe('P5: select several', () => {
  const four = () => fromDetected([box(0, 0, 0.1, 0.1), box(0.2, 0, 0.1, 0.1), box(0.4, 0, 0.1, 0.1), box(0.6, 0, 0.1, 0.1)]);

  it('a tap picks a box, a second tap unpicks it', () => {
    const picks = togglePick(new Set(), 'a');
    expect([...picks]).toEqual(['a']);
    expect(togglePick(picks, 'a').size).toBe(0);
    expect(picks.size).toBe(1); // the old set is not changed
  });

  it('removing the picked boxes is one undo step, and undo brings them all back', () => {
    const list = four();
    const s0: EditState = { ...emptyEdit(), boxes: list };
    const ids = new Set([list[0].id, list[2].id, list[3].id]);
    const s1 = commitBoxes(s0, setRemovedMany(list, ids, true));
    expect(summarize(s1.boxes)).toMatchObject({ pins: 1, removed: 3 });
    expect(s1.history).toHaveLength(1);
    const back = undoEdit(s1);
    expect(summarize(back.boxes)).toMatchObject({ pins: 4, removed: 0 });
    expect(summarize(redoEdit(back).boxes)).toMatchObject({ pins: 1, removed: 3 });
  });

  it('restoring several works the same way and leaves other boxes alone', () => {
    const base = four();
    const all = setRemovedMany(base, new Set(base.map((b) => b.id)), true);
    const restored = setRemovedMany(all, new Set([base[1].id]), false);
    expect(restored.map((b) => b.removed)).toEqual([true, false, true, true]);
    expect(restored[0]).toBe(all[0]); // unchanged boxes are the same objects
  });

  it('counts and splits the picks into boxes to remove and boxes to restore', () => {
    const base = four();
    const list = setRemoved(base, base[1].id, true);
    const picks = new Set([base[0].id, base[1].id, base[2].id]);
    expect(pickCounts(list, picks)).toEqual({ live: 2, removed: 1 });
    expect([...picksOfKind(list, picks, false)].sort()).toEqual([base[0].id, base[2].id].sort());
    expect([...picksOfKind(list, picks, true)]).toEqual([base[1].id]);
  });

  it('picks of boxes that no longer exist, or are hidden, do not count', () => {
    const base = four();
    const list = setRemoved(base, base[1].id, true);
    const picks = new Set([base[0].id, base[1].id, 'gone']);
    expect([...livePicks(list, picks, false)].sort()).toEqual([base[0].id, base[1].id].sort());
    expect([...livePicks(list, picks, true)]).toEqual([base[0].id]);
  });
});

describe('P5: drag a rectangle to pick boxes', () => {
  // Centres at x = 0.05, 0.25, 0.45, 0.65 (y = 0.05)
  const four = () => fromDetected([box(0, 0, 0.1, 0.1), box(0.2, 0, 0.1, 0.1), box(0.4, 0, 0.1, 0.1), box(0.6, 0, 0.1, 0.1)]);

  it('picks the boxes whose centre is inside, not ones it only grazes', () => {
    const list = four();
    // Covers the 2nd and 3rd centres, and overlaps the 1st and 4th boxes without their centres
    const ids = boxesInRect(list, { x: 0.08, y: 0, w: 0.55, h: 0.2 }, false);
    expect(ids).toEqual([list[1].id, list[2].id]);
  });

  it('leaves out hidden removed boxes, but picks shown ones', () => {
    const base = four();
    const list = setRemoved(base, base[1].id, true);
    const rect = { x: 0, y: 0, w: 1, h: 1 };
    expect(boxesInRect(list, rect, true)).toEqual([base[0].id, base[2].id, base[3].id]);
    expect(boxesInRect(list, rect, false)).toHaveLength(4);
  });

  it('adds to what was already picked', () => {
    const picks = addPicks(new Set(['a', 'b']), ['b', 'c']);
    expect([...picks].sort()).toEqual(['a', 'b', 'c']);
  });

  it('a press that has not moved far enough is still a tap, not a rectangle', () => {
    const d = pressDraw(1, 100, 100, 0.1, 0.2);
    expect(drawTo(d, 103, 102, W, H).rect).toBeNull();
    expect(drawTo(d, 100 + DRAG_THRESHOLD_PX + 1, 100, W, H).rect).not.toBeNull();
  });
});
