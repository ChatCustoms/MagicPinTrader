'use client';

// Bulk Pin Scanner box editor: the photo with one box per pin, which the
// user can select, move, resize, add, remove (and restore), split and
// merge. Built for touch first: a selected box and its corner handles take
// the finger (touch-action: none); everywhere else a swipe scrolls the
// zoomed photo, so panning still works.
//
// All changes go through onChange; `begin` is called once when a drag
// really starts (past a few pixels, so taps never count) so the parent can
// save an undo step for the whole drag, not every move. A pinch during a
// drag puts the box back and calls `cancelStep` to drop that step.

import { useRef } from 'react';
import { stackOrder, type Corner, type EditBox } from '@/lib/scanner/boxes';
import { cancelDrag, dragTo, pressBox, type DragState } from '@/lib/scanner/drag';
import { usePinchZoom } from './use-pinch-zoom';

export type EditMode = 'select' | 'add' | 'merge';

interface Props {
  image: string;
  zoom: number;
  onZoom: (zoom: number) => void; // two-finger pinch
  boxes: EditBox[];
  selectedId: string | null;
  mode: EditMode;
  onSelect: (id: string | null) => void;
  onTapBox: (id: string) => void; // used in merge mode
  onAddAt: (x: number, y: number) => void; // add mode: tap position (0..1)
  begin: () => void;
  cancelStep: () => void; // drops the undo step saved by begin
  onChange: (boxes: EditBox[]) => void;
}

const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

export function BoxEditor(props: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  // A second finger turns a drag into a pinch: stop dragging the box, and
  // if it had already moved, put it back and forget its undo step
  usePinchZoom(scroller, props.zoom, props.onZoom, () => {
    const cancel = cancelDrag(drag.current);
    drag.current = null;
    if (cancel.restore) props.onChange(cancel.restore);
    if (cancel.dropStep) props.cancelStep();
  });
  // A drag ends with a click; this stops that click from (de)selecting
  const justDragged = useRef(false);
  const swallowClick = () => {
    const was = justDragged.current;
    justDragged.current = false;
    return was;
  };

  const startDrag = (e: React.PointerEvent, id: string, corner: Corner | null) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // No undo step yet: only once the press turns into a drag (dragTo)
    drag.current = pressBox(e.pointerId, e.clientX, e.clientY, props.boxes, id, corner);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const rect = surface.current!.getBoundingClientRect();
    const step = dragTo(d, e.clientX, e.clientY, rect.width, rect.height);
    drag.current = step.state;
    if (step.begin) props.begin();
    if (step.boxes) props.onChange(step.boxes);
  };

  const endDrag = (e: React.PointerEvent) => {
    if (drag.current?.pointerId !== e.pointerId) return;
    justDragged.current = drag.current.began;
    drag.current = null;
  };

  const onSurfaceClick = (e: React.MouseEvent) => {
    if (swallowClick()) return;
    if (props.mode !== 'add') {
      props.onSelect(null);
      return;
    }
    const rect = surface.current!.getBoundingClientRect();
    props.onAddAt((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
  };

  let number = 0;
  const stack = stackOrder(props.boxes);
  return (
    <div ref={scroller} className="max-h-[70vh] overflow-auto rounded-lg border border-border bg-muted">
      <div
        ref={surface}
        className={`relative isolate ${props.mode === 'add' ? 'cursor-crosshair' : ''}`}
        style={{ width: `${props.zoom * 100}%` }}
        onClick={onSurfaceClick}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={props.image} alt="Your pin board" className="block w-full select-none" draggable={false} />

        {props.boxes.map((b) => {
          const selected = b.id === props.selectedId;
          const label = b.removed ? '✕' : String(++number);
          const style = b.removed
            ? 'border-dashed border-white/80 bg-black/30 opacity-70'
            : b.flag
              ? 'border-dashed border-rose-500'
              : b.source === 'manual'
                ? 'border-sky-400'
                : 'border-secondary';
          const badge = b.removed
            ? 'bg-white/80 text-black'
            : b.flag
              ? 'bg-rose-500 text-white'
              : b.source === 'manual'
                ? 'bg-sky-400 text-black'
                : 'bg-secondary text-secondary-foreground';
          const canDrag = selected && !b.removed && props.mode === 'select';
          return (
            <div
              key={b.id}
              role="button"
              tabIndex={0}
              aria-label={`${b.removed ? 'Removed box' : `Pin ${label}`}${selected ? ', selected' : ''}`}
              aria-pressed={selected}
              onClick={(e) => {
                e.stopPropagation();
                if (swallowClick()) return;
                if (props.mode === 'merge') props.onTapBox(b.id);
                else if (props.mode === 'select') props.onSelect(selected ? null : b.id);
                else props.onSelect(b.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  props.onSelect(selected ? null : b.id);
                }
              }}
              onPointerDown={canDrag ? (e) => startDrag(e, b.id, null) : undefined}
              className={`absolute rounded-sm border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.55)] ${style} ${
                selected ? 'ring-2 ring-primary ring-offset-1 bg-primary/15' : ''
              } ${canDrag ? 'cursor-move' : ''}`}
              style={{
                // Smaller boxes above bigger ones, removed ones lowest; the
                // selected box above all, so its corner handles can be reached
                zIndex: selected ? props.boxes.length + 1 : stack.get(b.id),
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
                touchAction: canDrag ? 'none' : 'manipulation',
              }}
            >
              <span className={`pointer-events-none absolute -left-0.5 -top-0.5 rounded-br px-1 text-[10px] font-bold leading-4 ${badge}`}>
                {label}
              </span>
              {canDrag &&
                CORNERS.map((c) => (
                  <span
                    key={c}
                    aria-hidden
                    onPointerDown={(e) => startDrag(e, b.id, c)}
                    className="absolute h-6 w-6 rounded-full border-2 border-white bg-primary shadow"
                    style={{
                      left: c.endsWith('w') ? 0 : '100%',
                      top: c.startsWith('n') ? 0 : '100%',
                      transform: 'translate(-50%, -50%)',
                      touchAction: 'none',
                      cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize',
                    }}
                  />
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
