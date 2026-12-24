// Bulk Pin Scanner box editor (Phase 5, P1): regression tests for the four
// editor bugs. Pure logic only: the editor component calls these functions.
import { describe, expect, it } from 'vitest';
import { fromDetected, rotateBoxes, setRemoved, stackOrder, type EditBox } from '@/lib/scanner/boxes';
import { cancelDrag, dragTo, DRAG_THRESHOLD_PX, pressBox } from '@/lib/scanner/drag';
import { commitBoxes, dropStep, emptyEdit, MAX_UNDO, rotateEdit, saveStep, undoEdit, type EditState } from '@/lib/scanner/history';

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
