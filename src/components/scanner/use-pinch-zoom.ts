'use client';

// Two-finger pinch to zoom the scanner photo, for touch screens.
//
// iPhone Safari won't pinch-zoom inside the editor (the box editor takes
// touches for dragging), so the pinch is handled here instead: it changes
// the photo's own zoom and keeps the point between the fingers in place.
// One-finger swipes are left alone, so they still scroll the photo.
// Native touch listeners (not React's) are used because only they can be
// non-passive, which is needed to stop Safari's own page zoom.

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { pinchAnchor, pinchScroll } from '@/lib/scanner/touch-layout';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

export function usePinchZoom(
  scrollRef: RefObject<HTMLDivElement | null>,
  zoom: number,
  setZoom: (z: number) => void,
  onPinchStart?: () => void,
  pad = 0 // space around the photo inside the scroll area, which doesn't scale
) {
  // Latest values for the long-lived touch listeners below
  const zoomRef = useRef(zoom);
  const setZoomRef = useRef(setZoom);
  const startRef = useRef(onPinchStart);
  const padRef = useRef(pad);
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    setZoomRef.current = setZoom;
    startRef.current = onPinchStart;
    padRef.current = pad;
  });
  // Scroll position to apply once the new zoom has been laid out
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const p = pendingScroll.current;
    if (el && p) {
      el.scrollLeft = p.left;
      el.scrollTop = p.top;
      pendingScroll.current = null;
    }
  }, [zoom, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let pinch: { dist: number; zoom: number; px: number; py: number } | null = null;

    const measure = (t: TouchList) => {
      const rect = el.getBoundingClientRect();
      const [a, b] = [t[0], t[1]];
      return {
        dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        mx: (a.clientX + b.clientX) / 2 - rect.left,
        my: (a.clientY + b.clientY) / 2 - rect.top,
      };
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const m = measure(e.touches);
      const z = zoomRef.current;
      // The photo point under the fingers, in zoom-1 units
      pinch = {
        dist: m.dist || 1, zoom: z,
        px: pinchAnchor(el.scrollLeft, m.mx, z, padRef.current),
        py: pinchAnchor(el.scrollTop, m.my, z, padRef.current),
      };
      startRef.current?.();
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const m = measure(e.touches);
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (pinch.zoom * m.dist) / pinch.dist));
      // Keep that photo point under the fingers (which may also have moved)
      pendingScroll.current = {
        left: pinchScroll(pinch.px, z, m.mx, padRef.current),
        top: pinchScroll(pinch.py, z, m.my, padRef.current),
      };
      if (Math.abs(z - zoomRef.current) > 0.001) setZoomRef.current(z);
      else {
        el.scrollLeft = pendingScroll.current.left;
        el.scrollTop = pendingScroll.current.top;
        pendingScroll.current = null;
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    // Safari's own pinch gesture events: stop page zoom over the photo
    const stopGesture = (e: Event) => e.preventDefault();

    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    el.addEventListener('gesturestart', stopGesture);
    el.addEventListener('gesturechange', stopGesture);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', stopGesture);
      el.removeEventListener('gesturechange', stopGesture);
    };
  }, [scrollRef]);
}

// Zoom buttons step through these; pinching can land anywhere between
export const ZOOM_STEPS = [1, 1.5, 2, 3, 4];
export const zoomIn = (z: number) => ZOOM_STEPS.find((s) => s > z + 0.01) ?? MAX_ZOOM;
export const zoomOut = (z: number) => [...ZOOM_STEPS].reverse().find((s) => s < z - 0.01) ?? MIN_ZOOM;
