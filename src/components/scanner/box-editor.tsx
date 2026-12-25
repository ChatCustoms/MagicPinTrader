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
//
// Touch (P3): handles have 44 px touch areas around a smaller visible dot;
// edge handles appear when the box is big enough on screen; on a small box
// the corner areas sit outside it so the box itself stays draggable. A
// selected box that fills much of the view doesn't take one-finger touches
// (so the photo can still be panned); it is moved by its move grip instead.
// On touch screens an action bar (`actions`) sits next to the selected box.
//
// Add mode (P4): a tap drops a typical-size box (onAddAt); a one-finger or
// mouse drag draws one corner to corner (onDrawBox); two fingers still zoom
// and pan. Existing boxes let taps and drags through, so a pin can be added
// on top of a junk or merged box.
//
// Crowded sheets (P5): in 'several' mode a tap picks or unpicks a box
// (onTapBox, shown by `picked`), for removing or restoring many at once;
// a one-finger or mouse drag draws a rectangle that picks every box whose
// centre is inside it (onPickRect). Two fingers still zoom and pan.
// With hideRemoved, removed boxes aren't drawn at all.

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Move } from 'lucide-react';
import { boxesInRect } from '@/lib/scanner/picks';
import { stackOrder, type Corner, type EditBox, type Edge, type Handle } from '@/lib/scanner/boxes';
import {
  cancelDrag, drawTo, dragTo, pressBox, pressDraw, type DragState, type DrawState, type FracRect,
} from '@/lib/scanner/drag';
import {
  actionBarPosition, barGap, handleLayout, isLargeOnScreen, PHOTO_PAD_PX, TOUCH_PX, type HandleLayout,
} from '@/lib/scanner/touch-layout';
import { usePinchZoom } from './use-pinch-zoom';

export type EditMode = 'select' | 'add' | 'merge' | 'several';

interface Props {
  image: string;
  zoom: number;
  onZoom: (zoom: number) => void; // two-finger pinch
  boxes: EditBox[];
  selectedId: string | null;
  mode: EditMode;
  onSelect: (id: string | null) => void;
  onTapBox: (id: string) => void; // merge mode: the box to join; several mode: pick or unpick
  picked?: ReadonlySet<string>; // several mode: the picked boxes
  onPickRect?: (rect: FracRect) => void; // several mode: a rectangle dragged across boxes
  hideRemoved?: boolean; // don't draw removed boxes
  onAddAt: (x: number, y: number) => void; // add mode: tap position (0..1)
  onDrawBox: (rect: FracRect) => void; // add mode: a box drawn by dragging
  begin: () => void;
  cancelStep: () => void; // drops the undo step saved by begin
  onChange: (boxes: EditBox[]) => void;
  actions?: ReactNode; // buttons for the selected box (touch screens)
}

const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

const CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
};

// An element's size, kept up to date (zoom, rotation, window size)
function useSize(el: HTMLElement | null) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return size;
}

// Where a handle's touch area and visible dot go, as CSS for the area
function handleStyle(h: Handle, layout: HandleLayout): React.CSSProperties {
  const x = h.includes('w') ? 0 : h.includes('e') ? 100 : 50;
  const y = h.includes('n') ? 0 : h.includes('s') ? 100 : 50;
  // Centred on the corner or edge, or (small box) just outside the corner
  const tx = layout.outside && h.length === 2 ? (x === 0 ? -100 : 0) : -50;
  const ty = layout.outside && h.length === 2 ? (y === 0 ? -100 : 0) : -50;
  return {
    left: `${x}%`, top: `${y}%`, width: TOUCH_PX, height: TOUCH_PX,
    transform: `translate(${tx}%, ${ty}%)`, touchAction: 'none', cursor: CURSOR[h],
  };
}

// The visible dot inside the touch area: on the box's corner or edge
function dotStyle(h: Handle, layout: HandleLayout): React.CSSProperties {
  const corner = h.length === 2;
  const pos = (low: boolean) => (layout.outside && corner ? (low ? '100%' : '0%') : '50%');
  return {
    left: pos(h.includes('w')), top: pos(h.includes('n')),
    transform: 'translate(-50%, -50%)',
    width: corner ? 20 : h === 'n' || h === 's' ? 24 : 12,
    height: corner ? 20 : h === 'n' || h === 's' ? 12 : 24,
  };
}

export function BoxEditor(props: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  // Add mode: the box being drawn, and its preview on screen
  const draw = useRef<DrawState | null>(null);
  const [drawn, setDrawn] = useState<FracRect | null>(null);
  // A second finger turns a drag into a pinch: stop dragging the box, and
  // if it had already moved, put it back and forget its undo step. A box
  // being drawn is dropped.
  usePinchZoom(scroller, props.zoom, props.onZoom, () => {
    const cancel = cancelDrag(drag.current);
    drag.current = null;
    if (cancel.restore) props.onChange(cancel.restore);
    if (cancel.dropStep) props.cancelStep();
    draw.current = null;
    setDrawn(null);
  }, PHOTO_PAD_PX);
  // Sizes on screen: the photo, the visible area, and the action bar
  const [photoEl, setPhotoEl] = useState<HTMLDivElement | null>(null);
  const [viewEl, setViewEl] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const photoSize = useSize(photoEl);
  const viewSize = useSize(viewEl);
  const barSize = useSize(bar);
  const scrollerRef = useCallback((n: HTMLDivElement | null) => { scroller.current = n; setViewEl(n); }, []);
  const surfaceRef = useCallback((n: HTMLDivElement | null) => { surface.current = n; setPhotoEl(n); }, []);
  // A drag ends with a click; this stops that click from (de)selecting
  const justDragged = useRef(false);
  const swallowClick = () => {
    const was = justDragged.current;
    justDragged.current = false;
    return was;
  };

  const startDrag = (e: React.PointerEvent, id: string, corner: Handle | null) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // No undo step yet: only once the press turns into a drag (dragTo)
    drag.current = pressBox(e.pointerId, e.clientX, e.clientY, props.boxes, id, corner);
  };

  // Handles and the move grip say which box and which handle they belong to
  const onHandleDown = (e: React.PointerEvent<HTMLElement>) => {
    const { box, handle } = e.currentTarget.dataset;
    if (box) startDrag(e, box, handle && handle !== 'move' ? (handle as Handle) : null);
  };

  // Nor taps on a handle or the grip; the click that ends a drag from one
  // of them is used up here, so the next tap isn't ignored
  const onHandleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    swallowClick();
  };

  // Add mode: a press on the photo may become a drawn box. Several mode: a
  // press (on the photo or a box) may become a picking rectangle; the
  // pointer is only captured once it moves, so a tap still reaches the box.
  const onSurfaceDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const picking = props.mode === 'several';
    if ((props.mode !== 'add' && !picking) || !e.isPrimary || e.button !== 0) return;
    if (!picking) e.currentTarget.setPointerCapture(e.pointerId);
    else if (e.pointerType === 'mouse') e.preventDefault(); // a mouse drag mustn't select text
    const rect = e.currentTarget.getBoundingClientRect();
    draw.current = pressDraw(e.pointerId, e.clientX, e.clientY,
      (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const dr = draw.current;
    if (dr && dr.pointerId === e.pointerId) {
      const rect = surface.current!.getBoundingClientRect();
      const step = drawTo(dr, e.clientX, e.clientY, rect.width, rect.height);
      if (step.state.began && !dr.began && props.mode === 'several') surface.current!.setPointerCapture(e.pointerId);
      draw.current = step.state;
      if (step.rect) setDrawn(step.rect);
      return;
    }
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const rect = surface.current!.getBoundingClientRect();
    const step = dragTo(d, e.clientX, e.clientY, rect.width, rect.height);
    drag.current = step.state;
    if (step.begin) props.begin();
    if (step.boxes) props.onChange(step.boxes);
  };

  const endDrag = (e: React.PointerEvent) => {
    const dr = draw.current;
    if (dr && dr.pointerId === e.pointerId) {
      draw.current = null;
      setDrawn(null);
      // A drawn box is added on release (not on cancel); a tap is left to
      // the click that follows, which drops a typical-size box
      if (e.type !== 'pointerup') return;
      const rect = surface.current!.getBoundingClientRect();
      const end = drawTo(dr, e.clientX, e.clientY, rect.width, rect.height);
      justDragged.current = end.state.began;
      if (end.rect) {
        if (props.mode === 'several') props.onPickRect?.(end.rect);
        else props.onDrawBox(end.rect);
      }
      return;
    }
    if (drag.current?.pointerId !== e.pointerId) return;
    justDragged.current = drag.current.began;
    drag.current = null;
  };

  const onSurfaceClick = (e: React.MouseEvent) => {
    if (swallowClick()) return;
    if (props.mode === 'several') return; // a stray tap mustn't lose the picks
    if (props.mode !== 'add') {
      props.onSelect(null);
      return;
    }
    const rect = surface.current!.getBoundingClientRect();
    props.onAddAt((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
  };

  let number = 0;
  // Several mode: boxes inside the rectangle being dragged show as picked
  const inRect = props.mode === 'several' && drawn ? new Set(boxesInRect(props.boxes, drawn, !!props.hideRemoved)) : null;
  const stack = stackOrder(props.boxes);
  const selectedBox = props.boxes.find((b) => b.id === props.selectedId) ?? null;
  // The selected box on screen
  const sel = selectedBox && {
    left: selectedBox.x * photoSize.w, top: selectedBox.y * photoSize.h,
    width: selectedBox.w * photoSize.w, height: selectedBox.h * photoSize.h,
  };
  const layout = handleLayout(sel?.width ?? 0, sel?.height ?? 0);
  const large = !!sel && isLargeOnScreen(sel.width, sel.height, viewSize.w, viewSize.h);
  const barAt = sel && actionBarPosition(sel, photoSize.w, photoSize.h, barSize.w, barSize.h, barGap(layout));
  const handles: Handle[] = [
    ...CORNERS,
    ...(layout.edgesTopBottom ? (['n', 's'] as Edge[]) : []),
    ...(layout.edgesLeftRight ? (['w', 'e'] as Edge[]) : []),
  ];
  // Taps on the action bar mustn't (de)select boxes
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div ref={scrollerRef} className="max-h-[70vh] overflow-auto rounded-lg border border-border bg-muted">
      {/* Padding around the photo (it doesn't zoom) keeps edge handles in view */}
      <div style={{
        width: `calc(${props.zoom} * (100% - ${2 * PHOTO_PAD_PX}px) + ${2 * PHOTO_PAD_PX}px)`,
        padding: PHOTO_PAD_PX,
      }}>
      <div
        ref={surfaceRef}
        className={`relative isolate ${props.mode === 'add' ? 'cursor-crosshair' : ''}`}
        // In add mode one finger draws; two fingers still zoom and pan
        style={{ touchAction: props.mode === 'add' || props.mode === 'several' ? 'none' : undefined }}
        onClick={onSurfaceClick}
        onPointerDown={onSurfaceDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={props.image} alt="Your pin board" className="block w-full select-none" draggable={false} />

        {props.boxes.map((b) => {
          if (!b.removed) ++number; // numbers stay the same when removed boxes are hidden
          if (b.removed && props.hideRemoved) return null;
          const picking = props.mode === 'several';
          const selected = picking ? !!props.picked?.has(b.id) || !!inRect?.has(b.id) : b.id === props.selectedId;
          const label = b.removed ? '✕' : String(number);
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
          // A large selected box lets one finger pan the photo (not on a mouse)
          const takesTouch = canDrag && !large;
          return (
            <div
              key={b.id}
              role="button"
              tabIndex={0}
              aria-label={`${b.removed ? 'Removed box' : `Pin ${label}`}${selected ? (picking ? ', picked' : ', selected') : ''}`}
              aria-pressed={selected}
              onClick={(e) => {
                e.stopPropagation();
                if (swallowClick()) return;
                if (props.mode === 'merge' || picking) props.onTapBox(b.id);
                else if (props.mode === 'select') props.onSelect(selected ? null : b.id);
                else props.onSelect(b.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (picking) props.onTapBox(b.id);
                  else props.onSelect(selected ? null : b.id);
                }
              }}
              onPointerDown={canDrag ? (e) => {
                if (large && e.pointerType === 'touch') return; // pan; move with the grip
                startDrag(e, b.id, null);
              } : undefined}
              className={`absolute rounded-sm border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.55)] ${style} ${
                selected ? 'ring-2 ring-primary ring-offset-1 bg-primary/15' : ''
              } ${canDrag ? 'cursor-move' : ''}`}
              style={{
                // Smaller boxes above bigger ones, removed ones lowest; the
                // selected box above all, so its corner handles can be reached
                zIndex: selected && !picking ? props.boxes.length + 1 : stack.get(b.id),
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
                touchAction: takesTouch ? 'none' : 'manipulation',
                // Add mode: taps and drags go through to the photo
                pointerEvents: props.mode === 'add' ? 'none' : undefined,
              }}
            >
              <span className={`pointer-events-none absolute -left-0.5 -top-0.5 rounded-br px-1 text-[10px] font-bold leading-4 ${badge}`}>
                {label}
              </span>
              {picking && selected && (
                <span className="pointer-events-none absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-primary text-primary-foreground shadow">
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
              )}
              {canDrag &&
                handles.map((h) => (
                  <span
                    key={h}
                    aria-hidden
                    data-box={b.id}
                    data-handle={h}
                    onPointerDown={onHandleDown}
                    onClick={onHandleClick}
                    className="absolute"
                    style={handleStyle(h, layout)}
                  >
                    <span className="pointer-events-none absolute rounded-full border-2 border-white bg-primary shadow"
                      style={dotStyle(h, layout)} />
                  </span>
                ))}
              {canDrag && large && (
                <span
                  aria-hidden
                  data-box={b.id}
                  data-handle="move"
                  onPointerDown={onHandleDown}
                  onClick={onHandleClick}
                  className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 cursor-move items-center justify-center rounded-full border-2 border-white bg-primary text-primary-foreground shadow"
                  style={{ width: TOUCH_PX, height: TOUCH_PX, touchAction: 'none' }}
                >
                  <Move className="h-5 w-5" />
                </span>
              )}
            </div>
          );
        })}

        {/* The box being drawn in add mode, or the picking rectangle */}
        {drawn && (
          <div
            aria-hidden
            className={`pointer-events-none absolute rounded-sm border-2 border-dashed ${
              props.mode === 'several' ? 'border-primary bg-primary/10' : 'border-sky-400 bg-sky-400/15'
            }`}
            style={{
              zIndex: props.boxes.length + 2,
              left: `${drawn.x * 100}%`, top: `${drawn.y * 100}%`,
              width: `${drawn.w * 100}%`, height: `${drawn.h * 100}%`,
            }}
          />
        )}

        {/* Actions for the selected box, next to it (touch screens only) */}
        {props.actions && barAt && (
          <div
            ref={setBar}
            role="toolbar"
            aria-label="Selected box"
            onClick={stop}
            onPointerDown={stop}
            className="absolute hidden items-center gap-1 rounded-lg border border-border bg-background/95 p-1 shadow-lg pointer-coarse:flex"
            style={{
              left: barAt.left, top: barAt.top, zIndex: props.boxes.length + 2,
              visibility: barSize.w ? 'visible' : 'hidden', touchAction: 'manipulation',
            }}
          >
            {props.actions}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
