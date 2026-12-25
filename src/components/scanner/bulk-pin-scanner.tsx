'use client';

// Bulk Pin Scanner: one photo of a whole pin board -> one box per pin,
// found automatically and corrected by hand -> one full-resolution image
// per pin, reviewed in a gallery -> the chosen images handed to Add many
// (onContinue), a round at a time. Everything here happens on the device;
// nothing is uploaded until the user taps Add all in Add many, which then
// uploads only those single-pin images, through its usual checks.

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Camera, Check, CheckSquare, Combine, Eye, EyeOff, ImageIcon, Loader2, Plus, RotateCcw, RotateCw, ScanSearch, ShieldCheck, SplitSquareHorizontal,
  Redo2, Scissors, Trash2, Undo2, Undo, X, ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react';
import { loadPhoto, previewUrl, detectionPixels, ScannerImageError, type LoadedPhoto } from '@/lib/scanner/image';
import { detectPins, DetectCancelled, stopScanner } from '@/lib/scanner/detect-client';
import {
  DETECT_METHODS,
  SENSITIVITIES,
  type DetectMethod,
  type DetectStage,
  type Rotation,
  type Sensitivity,
} from '@/lib/scanner/types';
import {
  addBox, addRect, confirmBox, fromDetected, mergeBoxes, setRemoved, setRemovedMany, splitBox, summarize, typicalSize,
  type EditBox,
} from '@/lib/scanner/boxes';
import { addedSince, type FracRect } from '@/lib/scanner/drag';
import {
  commitBoxes, dropStep, emptyEdit, endNudge, keepSelection, nudgeEdit, NUDGE, NUDGE_BIG, redoEdit, rotateEdit,
  saveStep, undoEdit, type EditState,
} from '@/lib/scanner/history';
import { addPicks, boxesInRect, livePicks, pickCounts, picksOfKind, togglePick } from '@/lib/scanner/picks';
import { BoxEditor, type EditMode } from './box-editor';
import { CropGallery, type Crop } from './crop-gallery';
import { cropBox, DEFAULT_CROP_PADDING } from '@/lib/scanner/crop';
import { MAX_ZOOM, MIN_ZOOM, zoomIn, zoomOut } from './use-pinch-zoom';

type Stage = 'pick' | 'opening' | 'preview' | 'detecting' | 'results' | 'cutting' | 'crops';

// Padding choices for the pin images (share of the pin's longer side)
const PADDINGS = [0, 0.04, DEFAULT_CROP_PADDING, 0.12, 0.16];

// Buttons are 44 px tall on touch screens (easier to hit), as on desktop otherwise
const TOUCH = 'pointer-coarse:h-11 pointer-coarse:min-w-11';

interface BoxAction {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  quiet?: boolean; // Done: a plain button
}

// Arrow keys: which way each moves the selected box
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

const STAGE_TEXT: Record<DetectStage | 'preparing', string> = {
  preparing: 'Preparing photograph…',
  loading: 'Loading the scanner (the first time downloads about 3.5 MB)…',
  detecting: 'Detecting potential pins…',
};

interface Props {
  // False while hidden (Add many is working on a round): no shortcuts
  active: boolean;
  // Add many's limit per round (it matches the hourly upload limits)
  maxPerRound: number;
  onContinue: (files: File[], labels: string[]) => void;
}

export function BulkPinScanner({ active, maxPerRound, onContinue }: Props) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [stage, setStage] = useState<Stage>('pick');
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [method, setMethod] = useState<DetectMethod>(DETECT_METHODS[0].id);
  const [sensitivity, setSensitivity] = useState<Sensitivity>(DETECT_METHODS[0].defaultSensitivity);
  const [progress, setProgress] = useState<DetectStage | 'preparing'>('preparing');
  const [lastRun, setLastRun] = useState<{ found: number; ms: number; tooMany: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);

  // The boxes being edited and the photo's rotation, with an undo history
  // of earlier versions of both (src/lib/scanner/history.ts)
  const [edit, setEdit] = useState<EditState>(() => emptyEdit());
  const { boxes, rotation, history, future } = edit;
  // While dragging: the boxes change, no undo step (begin saved one)
  const setBoxes = useCallback((next: EditBox[]) => setEdit((s) => ({ ...s, boxes: next })), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<EditMode>('select');
  // Add mode: the boxes there were when it began, to count what was added
  const [addStart, setAddStart] = useState<ReadonlySet<string>>(() => new Set());
  // Select several: the boxes picked so far; and whether removed boxes are hidden
  const [picks, setPicks] = useState<ReadonlySet<string>>(() => new Set());
  const [hideRemoved, setHideRemoved] = useState(false);

  // The cut pin images (full resolution), one per box
  const [crops, setCrops] = useState<Crop[]>([]);
  const [cutDone, setCutDone] = useState(0);
  const [padding, setPadding] = useState(DEFAULT_CROP_PADDING);
  const cutCancel = useRef(false);
  const cropsRef = useRef<Crop[]>([]);
  useEffect(() => {
    cropsRef.current = crops;
  }, [crops]);
  // Free the pin images when leaving the page
  useEffect(() => () => cropsRef.current.forEach((c) => URL.revokeObjectURL(c.url)), []);
  const dropCrops = () => {
    cropsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    cropsRef.current = [];
    setCrops([]);
  };

  // Free the preview image when it changes or the page closes
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);
  // Stop the worker when leaving the page
  useEffect(() => () => stopScanner(), []);

  // Redraw the preview when the photo or its rotation changes
  useEffect(() => {
    if (!photo) return;
    let cancelled = false;
    previewUrl(photo, rotation)
      .then((url) => {
        if (cancelled) URL.revokeObjectURL(url);
        else setPreview(url);
      })
      .catch(() => toast.error('Could not show this photo'));
    return () => {
      cancelled = true;
    };
  }, [photo, rotation]);

  // ---- Editing with undo ---------------------------------------------------

  // Saves the current boxes and rotation as an undo step (before a drag)
  const begin = useCallback(() => setEdit(saveStep), []);
  // A drag cancelled by a pinch: forget the step it saved
  const cancelStep = useCallback(() => setEdit(dropStep), []);

  // A complete change: one undo step
  const commit = useCallback((next: EditBox[]) => setEdit((s) => commitBoxes(s, next)), []);

  // Back or forward one step: boxes and rotation together. The selected box
  // stays selected if it still exists; an unfinished Join is cancelled, but
  // add mode stays on (undoing a wrong box shouldn't end adding).
  const undo = useCallback(() => {
    if (edit.history.length === 0) return;
    const next = undoEdit(edit);
    setEdit(next);
    setSelectedId((id) => keepSelection(next.boxes, id));
    setMode((m) => (m === 'merge' ? 'select' : m)); // stay in add mode
  }, [edit]);

  const redo = useCallback(() => {
    if (edit.future.length === 0) return;
    const next = redoEdit(edit);
    setEdit(next);
    setSelectedId((id) => keepSelection(next.boxes, id));
    setMode((m) => (m === 'merge' ? 'select' : m)); // stay in add mode
  }, [edit]);

  const selected = boxes.find((b) => b.id === selectedId) ?? null;

  // Select several: only picks that still exist and are on screen count
  const picked = livePicks(boxes, picks, hideRemoved);
  const pickedCount = pickCounts(boxes, picked);
  const startSeveral = () => {
    setPicks(new Set());
    setSelectedId(null);
    setMode('several');
  };
  // Remove (or restore) every picked box of that kind: one undo step. The
  // mode stays on for the next lot.
  const removePicked = useCallback((removed: boolean) => {
    const ids = picksOfKind(boxes, picked, !removed);
    if (ids.size === 0) return;
    commit(setRemovedMany(boxes, ids, removed));
    setPicks(new Set());
  }, [boxes, picked, commit]);

  // Hiding removed boxes: a selected removed box can't stay selected
  const toggleHideRemoved = () => {
    if (!hideRemoved && selected?.removed) setSelectedId(null);
    setHideRemoved(!hideRemoved);
  };

  const removeSelected = useCallback(() => {
    if (!selectedId) return;
    commit(setRemoved(boxes, selectedId, true));
    setSelectedId(null);
  }, [boxes, commit, selectedId]);

  // What can be done to the selected box: shown in the toolbar above the
  // photo, and (touch screens) in a bar next to the box
  const boxActions: BoxAction[] = !selected ? [] : selected.removed ? [
    { key: 'restore', label: 'Restore', icon: Undo, run: () => commit(setRemoved(boxes, selected.id, false)) },
    { key: 'done', label: 'Done', icon: X, run: () => setSelectedId(null), quiet: true },
  ] : [
    { key: 'remove', label: 'Remove', icon: Trash2, run: removeSelected },
    { key: 'split', label: 'Split in two', icon: SplitSquareHorizontal, run: () => {
      const r = splitBox(boxes, selected.id);
      commit(r.list);
      setSelectedId(r.id);
    } },
    { key: 'join', label: 'Join with…', icon: Combine, run: () => setMode('merge') },
    ...(selected.flag
      ? [{ key: 'ok', label: 'Looks right', icon: Check, run: () => commit(confirmBox(boxes, selected.id)) }]
      : []),
    { key: 'done', label: 'Done', icon: X, run: () => setSelectedId(null), quiet: true },
  ];

  // Desktop shortcuts: Delete removes the selected box, Escape cancels,
  // Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z or Ctrl+Y redoes, and the arrow keys
  // move the selected box (Shift for bigger steps). Off while typing in a
  // field and while Add many has the scanner hidden.
  useEffect(() => {
    if (stage !== 'results' || !active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement
        || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
      if (typing) return;
      const key = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      if (command && !e.altKey && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && key === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && mode === 'several') {
        e.preventDefault();
        removePicked(true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        removeSelected();
      } else if (e.key === 'Escape') {
        setMode('select');
        setSelectedId(null);
      } else if (!command && !e.altKey && Object.hasOwn(ARROWS, e.key) && mode === 'select' && selected && !selected.removed) {
        e.preventDefault(); // nudge the box instead of scrolling the photo
        const [dx, dy] = ARROWS[e.key];
        const step = e.shiftKey ? NUDGE_BIG : NUDGE;
        setEdit((s) => nudgeEdit(s, selected.id, dx * step, dy * step));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (Object.hasOwn(ARROWS, e.key)) setEdit(endNudge);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [stage, active, mode, selectedId, selected, removeSelected, removePicked, undo, redo]);

  // Warn before leaving while there is marked or cut work to lose
  const hasWork = boxes.length > 0 && (stage === 'results' || stage === 'cutting' || stage === 'crops');
  useEffect(() => {
    if (!hasWork) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasWork]);

  // ---- Photo and detection -------------------------------------------------

  const handleFile = async (list: FileList | null) => {
    const file = list?.[0];
    if (cameraRef.current) cameraRef.current.value = '';
    if (libraryRef.current) libraryRef.current.value = '';
    if (!file) return;

    const before = stage;
    setStage('opening');
    try {
      const loaded = await loadPhoto(file);
      dropCrops();
      setPhoto(loaded);
      setEdit(emptyEdit());
      setSelectedId(null);
      setMode('select');
      setLastRun(null);
      setZoom(1);
      setStage('preview');
    } catch (error) {
      toast.error(error instanceof ScannerImageError ? error.message : 'This photo could not be opened');
      setStage(before === 'opening' ? 'pick' : before);
    }
  };

  // Boxes turn with the photo, so edits are kept (one undo step)
  const rotate = (by: 90 | -90) => setEdit((s) => rotateEdit(s, by));

  const findPins = async (m = method, s = sensitivity) => {
    if (!photo) return;
    setMethod(m);
    setSensitivity(s);
    const before = stage;
    setStage('detecting');
    setProgress('preparing');
    setSelectedId(null);
    setMode('select');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // Let the progress message paint before the (brief) drawing work
      await new Promise((r) => setTimeout(r, 30));
      const pixels = detectionPixels(photo, rotation);
      const found = await detectPins(pixels, { method: m, sensitivity: s }, {
        signal: controller.signal,
        onStage: setProgress,
      });
      // Replacing the boxes is one undo step, so earlier edits can come back
      commit(fromDetected(found.boxes));
      setLastRun({ found: found.boxes.length, ms: found.ms, tooMany: found.tooMany });
      setStage('results');
    } catch (error) {
      if (!(error instanceof DetectCancelled)) {
        toast.error(error instanceof Error ? error.message : 'Detection failed');
      }
      setStage(before === 'results' ? 'results' : 'preview');
    } finally {
      abortRef.current = null;
    }
  };

  // No pins found, or detection isn't working: mark them all by hand
  const markByHand = () => {
    setStage('results');
    startAdding();
  };

  // Add mode stays on, for tap after tap, until Done
  const startAdding = () => {
    setAddStart(new Set(boxes.map((b) => b.id)));
    setSelectedId(null);
    setMode('add');
  };

  const reset = () => {
    abortRef.current?.abort();
    cutCancel.current = true;
    dropCrops(); // also forgets which pins were sent
    setPhoto(null);
    setPreview(null);
    setEdit((s) => emptyEdit(s.rotation));
    setSelectedId(null);
    setLastRun(null);
    setStage('pick');
  };

  // ---- Editor callbacks ----------------------------------------------------

  // Add mode: a tap drops a typical-size box; a drag draws one. Either way
  // the new box is selected (shown), and adding carries on.
  const onAddAt = (x: number, y: number) => {
    const size = typicalSize(boxes);
    const added = addBox(boxes, x, y, size.w, size.h);
    commit(added.list);
    setSelectedId(added.id);
  };

  const onDrawBox = (r: FracRect) => {
    const added = addRect(boxes, r.x, r.y, r.w, r.h);
    commit(added.list);
    setSelectedId(added.id);
  };

  const onTapBox = (id: string) => {
    if (mode === 'several') {
      setPicks((p) => togglePick(p, id));
      return;
    }
    if (mode === 'merge' && selectedId && id !== selectedId) {
      commit(mergeBoxes(boxes, selectedId, id));
      setMode('select');
    }
  };

  // ---- Pin images ----------------------------------------------------------

  // Cuts every box from the original photo at full resolution, one at a
  // time (keeps memory low on phones). Keeps each pin's tick and turn.
  const cutAll = async (pad = padding) => {
    if (!photo) return;
    const live = boxes.filter((b) => !b.removed);
    const before = new Map(cropsRef.current.map((c) => [c.boxId, c]));
    setSelectedId(null);
    setMode('select');
    setStage('cutting');
    setCutDone(0);
    cutCancel.current = false;
    const made: Crop[] = [];
    try {
      for (const b of live) {
        if (cutCancel.current) break;
        const old = before.get(b.id);
        const turn = old?.turn ?? 0;
        const image = await cropBox(photo, rotation, b, pad, turn);
        made.push({
          boxId: b.id,
          url: URL.createObjectURL(image.blob),
          blob: image.blob,
          width: image.width,
          height: image.height,
          turn,
          selected: old?.selected ?? true,
          sent: old?.sent ?? false,
          source: b.source,
          flagged: !!b.flag,
        });
        setCutDone(made.length);
        await new Promise((r) => setTimeout(r, 0)); // let the page update
      }
    } catch (error) {
      made.forEach((c) => URL.revokeObjectURL(c.url));
      toast.error(error instanceof Error ? error.message : 'Could not cut the pin images');
      setStage('results');
      return;
    }
    if (cutCancel.current) {
      made.forEach((c) => URL.revokeObjectURL(c.url));
      setStage('results');
      return;
    }
    dropCrops();
    cropsRef.current = made;
    setCrops(made);
    setStage('crops');
  };

  const changePadding = (pad: number) => {
    setPadding(pad);
    cutAll(pad);
  };

  const updateCrop = (boxId: string, patch: Partial<Crop>) =>
    setCrops((cs) => cs.map((c) => (c.boxId === boxId ? { ...c, ...patch } : c)));

  const turnCrop = async (boxId: string) => {
    const crop = crops.find((c) => c.boxId === boxId);
    const box = boxes.find((b) => b.id === boxId);
    if (!photo || !crop || !box) return;
    const turn = ((crop.turn + 90) % 360) as Rotation;
    try {
      const image = await cropBox(photo, rotation, box, padding, turn);
      URL.revokeObjectURL(crop.url);
      updateCrop(boxId, { turn, blob: image.blob, url: URL.createObjectURL(image.blob), width: image.width, height: image.height });
    } catch {
      toast.error('Could not turn this pin image');
    }
  };

  // Removing a pin image removes its box too (Undo in the editor restores it)
  const removeCrop = (boxId: string) => {
    commit(setRemoved(boxes, boxId, true));
    const crop = crops.find((c) => c.boxId === boxId);
    if (crop) URL.revokeObjectURL(crop.url);
    setCrops((cs) => cs.filter((c) => c.boxId !== boxId));
  };

  // Back to the photo with that pin's box selected
  const editCrop = (boxId: string) => {
    setStage('results');
    setMode('select');
    setSelectedId(boxId);
  };

  const selectAll = (selected: boolean) => setCrops((cs) => cs.map((c) => ({ ...c, selected })));

  // Hands the ticked pin images (up to one round) to Add many, as JPEG
  // files with labels, then marks them sent and unticks them so the next
  // round continues with the rest
  const continueToAddMany = () => {
    const ticked = crops.filter((c) => c.selected);
    const round = ticked.slice(0, maxPerRound);
    if (round.length === 0) return;
    const number = (c: Crop) => crops.indexOf(c) + 1;
    const files = round.map((c) => new File([c.blob], `board-pin-${number(c)}.jpg`, { type: 'image/jpeg' }));
    const labels = round.map((c) => `Board pin ${number(c)}`);
    const sentIds = new Set(round.map((c) => c.boxId));
    setCrops((cs) => cs.map((c) => (sentIds.has(c.boxId) ? { ...c, selected: false, sent: true } : c)));
    onContinue(files, labels);
  };

  const busy = stage === 'detecting' || stage === 'opening';
  const selectedCount = crops.filter((c) => c.selected).length;
  const sentCount = crops.filter((c) => c.sent).length;
  const counts = summarize(boxes);
  const editing = stage === 'results';

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-heading text-2xl font-bold text-primary">Bulk Pin Scanner</h2>
        <p className="mt-1 text-muted-foreground">
          Photograph an entire pin board and automatically extract individual pins into your collection or
          the MagicPinTrader catalog.
        </p>
        <p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          Your board photo is processed on this device and is never uploaded. Only the single-pin images you
          choose to add are uploaded, when you tap Add.
        </p>
      </div>

      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => handleFile(e.target.files)} />
      <input ref={libraryRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" className="hidden"
        onChange={(e) => handleFile(e.target.files)} />

      {(stage === 'pick' || stage === 'opening') && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Button onClick={() => cameraRef.current?.click()} disabled={busy}
            className="h-20 text-base bg-secondary text-secondary-foreground hover:bg-accent">
            <Camera className="mr-2 h-5 w-5" /> Take a photo
          </Button>
          <Button onClick={() => libraryRef.current?.click()} disabled={busy} variant="outline" className="h-20 text-base">
            {stage === 'opening' ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <ImageIcon className="mr-2 h-5 w-5" />}
            Choose an existing photo
          </Button>
          <p className="text-sm text-muted-foreground sm:col-span-2">
            Tips: shoot straight on, with the board in the middle of the photo, even light and no glare. For very
            large boards, photograph them in sections of about 20–30 pins for sharper pin images.
          </p>
        </div>
      )}

      {photo && preview && (stage === 'preview' || stage === 'detecting' || stage === 'results') && (
        <>
          {/* View controls */}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => rotate(-90)} disabled={busy} aria-label="Rotate left" className={TOUCH}>
              <RotateCcw className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" onClick={() => rotate(90)} disabled={busy} aria-label="Rotate right" className={TOUCH}>
              <RotateCw className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" onClick={() => setZoom(zoomOut(zoom))}
              disabled={zoom <= MIN_ZOOM + 0.01} aria-label="Zoom out" className={TOUCH}>
              <ZoomOut className="h-4 w-4" />
            </Button>
            <span className="w-10 text-center text-sm tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button size="sm" variant="outline" onClick={() => setZoom(zoomIn(zoom))}
              disabled={zoom >= MAX_ZOOM - 0.01} aria-label="Zoom in" className={TOUCH}>
              <ZoomIn className="h-4 w-4" />
            </Button>
            {editing && (
              <Button size="sm" variant="outline" onClick={undo} disabled={history.length === 0} className={`ml-auto ${TOUCH}`}
                title="Undo (Ctrl+Z or ⌘Z)">
                <Undo2 className="mr-1 h-4 w-4" /> Undo
              </Button>
            )}
            {editing && (
              <Button size="sm" variant="outline" onClick={redo} disabled={future.length === 0} className={TOUCH}
                title="Redo (Shift+Ctrl+Z, Ctrl+Y or Shift+⌘Z)">
                <Redo2 className="mr-1 h-4 w-4" /> Redo
              </Button>
            )}
          </div>

          {/* Edit toolbar: above the photo so it stays in reach on a phone */}
          {editing && (
            <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm">
              {mode === 'add' ? (
                <>
                  <span className="font-medium text-primary">
                    Tap where a pin was missed, or drag to draw its box.
                  </span>
                  <span className="tabular-nums text-muted-foreground" aria-live="polite">
                    {addedSince(boxes, addStart)} added
                  </span>
                  <Button size="sm" onClick={() => setMode('select')} className={TOUCH}>
                    <Check className="mr-1 h-4 w-4" /> Done
                  </Button>
                </>
              ) : mode === 'several' ? (
                <>
                  <span className="font-medium text-primary">Tap boxes, or drag across them, to pick them.</span>
                  <span className="tabular-nums text-muted-foreground" aria-live="polite">
                    {picked.size} picked
                  </span>
                  <Button size="sm" variant="outline" onClick={() => removePicked(true)}
                    disabled={pickedCount.live === 0} className={TOUCH}>
                    <Trash2 className="mr-1 h-4 w-4" /> Remove{pickedCount.live > 0 && ` (${pickedCount.live})`}
                  </Button>
                  {pickedCount.removed > 0 && (
                    <Button size="sm" variant="outline" onClick={() => removePicked(false)} className={TOUCH}>
                      <Undo className="mr-1 h-4 w-4" /> Restore ({pickedCount.removed})
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setMode('select')} className={TOUCH}>
                    <Check className="mr-1 h-4 w-4" /> Done
                  </Button>
                </>
              ) : mode === 'merge' ? (
                <>
                  <span className="font-medium text-primary">Tap the box to join with the selected one.</span>
                  <Button size="sm" variant="ghost" onClick={() => setMode('select')} className={TOUCH}>Cancel</Button>
                </>
              ) : selected ? (
                boxActions.map((a) => (
                  <Button key={a.key} size="sm" variant={a.quiet ? 'ghost' : 'outline'} onClick={a.run} className={TOUCH}>
                    {!a.quiet && <a.icon className="mr-1 h-4 w-4" />} {a.label}
                  </Button>
                ))
              ) : (
                <>
                  <Button size="sm" onClick={startAdding}
                    className={`bg-secondary text-secondary-foreground hover:bg-accent ${TOUCH}`}>
                    <Plus className="mr-1 h-4 w-4" /> Add a pin
                  </Button>
                  {boxes.length > 1 && (
                    <Button size="sm" variant="outline" onClick={startSeveral} className={TOUCH}>
                      <CheckSquare className="mr-1 h-4 w-4" /> Select several
                    </Button>
                  )}
                  {counts.removed > 0 && (
                    <Button size="sm" variant="outline" onClick={toggleHideRemoved} aria-pressed={hideRemoved} className={TOUCH}>
                      {hideRemoved ? <Eye className="mr-1 h-4 w-4" /> : <EyeOff className="mr-1 h-4 w-4" />}
                      {hideRemoved ? `Show removed (${counts.removed})` : `Hide removed (${counts.removed})`}
                    </Button>
                  )}
                  <span className="text-muted-foreground">Tap a box to move, resize, remove, split or join it.</span>
                </>
              )}
            </div>
          )}

          {/* Also shown before detection (no boxes yet), so pinch zoom works there too */}
          <BoxEditor
            image={preview}
            zoom={zoom}
            onZoom={setZoom}
            boxes={boxes}
            selectedId={editing ? selectedId : null}
            mode={editing ? mode : 'select'}
            onSelect={editing ? setSelectedId : () => {}}
            onTapBox={onTapBox}
            picked={picked}
            onPickRect={(r) => setPicks((p) => addPicks(p, boxesInRect(boxes, r, hideRemoved)))}
            hideRemoved={hideRemoved}
            onAddAt={onAddAt}
            onDrawBox={onDrawBox}
            actions={editing && mode === 'select' && boxActions.length > 0 ? boxActions.map((a) => (
              <Button key={a.key} size="icon" variant={a.quiet ? 'ghost' : 'outline'} onClick={a.run}
                aria-label={a.label} title={a.label} className="size-11">
                <a.icon className="h-5 w-5" />
              </Button>
            )) : undefined}
            begin={begin}
            cancelStep={cancelStep}
            onChange={setBoxes}
          />

          {stage === 'detecting' && (
            <Card className="border-border bg-card">
              <CardContent className="flex items-center gap-3 p-4 text-sm">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="flex-1">{STAGE_TEXT[progress]}</span>
                <Button size="sm" variant="outline" onClick={() => abortRef.current?.abort()}>
                  <X className="mr-1 h-4 w-4" /> Cancel
                </Button>
              </CardContent>
            </Card>
          )}

          {editing && (
            <Card className="border-border bg-card">
              <CardContent className="space-y-2 p-4 text-sm">
                <p className="text-base font-medium">
                  {counts.pins === 1 ? '1 pin marked' : `${counts.pins} pins marked`}
                </p>
                <p className="text-muted-foreground">
                  {lastRun && `${lastRun.found} found automatically (${(lastRun.ms / 1000).toFixed(1)} s)`}
                  {counts.added > 0 && ` · ${counts.added} added or adjusted by you`}
                  {counts.removed > 0 && ` · ${counts.removed} removed`}
                </p>
                {counts.toCheck > 0 && (
                  <p className="text-rose-600">
                    {counts.toCheck === 1 ? '1 box is' : `${counts.toCheck} boxes are`} much bigger than the others
                    (dashed red). Check each: it may be one big pin, several pins run together (Split in two), or
                    background (Remove).
                  </p>
                )}
                {lastRun && lastRun.found === 0 && (
                  <p className="text-muted-foreground">
                    No pins stood out from the background. Try another method or More below, or use Add a pin to
                    mark them yourself.
                  </p>
                )}
                {lastRun?.tooMany && (
                  <p className="text-muted-foreground">
                    This photo has a lot of shapes, so only the most pin-like 200 are shown. Photographing the board
                    in sections will work better.
                  </p>
                )}
                <Button onClick={() => cutAll()} disabled={counts.pins === 0}
                  className="bg-secondary text-secondary-foreground hover:bg-accent">
                  <Scissors className="mr-2 h-4 w-4" /> Cut pin images ({counts.pins})
                </Button>
                <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                  <span><span className="mr-1 inline-block h-3 w-3 border-2 border-secondary align-middle" />Found</span>
                  <span><span className="mr-1 inline-block h-3 w-3 border-2 border-sky-400 align-middle" />Added or adjusted by you</span>
                  <span><span className="mr-1 inline-block h-3 w-3 border-2 border-dashed border-rose-500 align-middle" />Check this one</span>
                  <span><span className="mr-1 inline-block h-3 w-3 border-2 border-dashed border-gray-400 bg-black/30 align-middle" />Removed (tap to restore{hideRemoved ? '; hidden now' : ''})</span>
                </div>
              </CardContent>
            </Card>
          )}

          {(stage === 'preview' || stage === 'results') && (
            <div className="space-y-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">What&apos;s in the photo?</p>
                <div className="flex flex-wrap gap-2">
                  {DETECT_METHODS.map((m) => (
                    <Button key={m.id} size="sm" variant={method === m.id ? 'default' : 'outline'} title={m.hint}
                      onClick={() => {
                        // Each method starts at its own best-measured sensitivity
                        if (stage === 'results') findPins(m.id, m.defaultSensitivity);
                        else {
                          setMethod(m.id);
                          setSensitivity(m.defaultSensitivity);
                        }
                      }}>
                      {m.label}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{DETECT_METHODS.find((m) => m.id === method)?.hint}</p>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium">How many to look for</p>
                <div className="flex flex-wrap gap-2">
                  {SENSITIVITIES.map((s) => (
                    <Button key={s.id} size="sm" variant={sensitivity === s.id ? 'default' : 'outline'}
                      onClick={() => (stage === 'results' ? findPins(method, s.id) : setSensitivity(s.id))}>
                      {s.label}
                    </Button>
                  ))}
                </div>
                {stage === 'results' && (
                  <p className="text-xs text-muted-foreground">
                    Changing these finds pins again and replaces the boxes. Undo brings your edits back.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => findPins()} className="bg-secondary text-secondary-foreground hover:bg-accent">
                  <ScanSearch className="mr-2 h-4 w-4" /> {stage === 'results' ? 'Find pins again' : 'Find pins'}
                </Button>
                {stage === 'preview' && (
                  <Button variant="outline" onClick={markByHand}>Mark pins by hand</Button>
                )}
                <Button variant="outline" onClick={() => libraryRef.current?.click()}>Use a different photo</Button>
                <Button variant="ghost" onClick={reset}>Start over</Button>
              </div>
            </div>
          )}
        </>
      )}

      {stage === 'cutting' && (
        <Card className="border-border bg-card">
          <CardContent className="flex items-center gap-3 p-4 text-sm">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="flex-1">
              Generating individual images… {cutDone} of {boxes.filter((b) => !b.removed).length}
            </span>
            <Button size="sm" variant="outline" onClick={() => (cutCancel.current = true)}>
              <X className="mr-1 h-4 w-4" /> Cancel
            </Button>
          </CardContent>
        </Card>
      )}

      {stage === 'crops' && (
        <div className="space-y-4">
          <Card className="border-border bg-card">
            <CardContent className="space-y-3 p-4 text-sm">
              <p className="text-base font-medium">Ready for review</p>
              <p>
                {crops.length} {crops.length === 1 ? 'pin' : 'pins'} detected.{' '}
                <strong>{crops.filter((c) => c.selected).length} selected for import.</strong>{' '}
                {crops.filter((c) => !c.selected).length} excluded.
                {sentCount > 0 && ` ${sentCount} already sent to Add many.`}
              </p>
              <p className="text-muted-foreground">
                Each image is cut from your original photo at full resolution and stays on this device. Untick any
                you don&apos;t want; tap an image to see it larger.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => selectAll(true)}>Select all</Button>
                <Button size="sm" variant="outline" onClick={() => selectAll(false)}>Select none</Button>
                <span className="ml-auto flex flex-wrap items-center gap-1">
                  <span className="text-muted-foreground">Space around each pin:</span>
                  {PADDINGS.map((p) => (
                    <Button key={p} size="sm" variant={Math.abs(padding - p) < 0.001 ? 'default' : 'outline'}
                      onClick={() => changePadding(p)} className="h-8 px-2">
                      {Math.round(p * 100)}%
                    </Button>
                  ))}
                </span>
              </div>
            </CardContent>
          </Card>

          <CropGallery
            crops={crops}
            onToggle={(id) => updateCrop(id, { selected: !crops.find((c) => c.boxId === id)?.selected })}
            onTurn={turnCrop}
            onEdit={editCrop}
            onRemove={removeCrop}
          />

          <div className="flex flex-wrap gap-3">
            <Button onClick={continueToAddMany} disabled={selectedCount === 0}
              className="bg-secondary text-secondary-foreground hover:bg-accent">
              {selectedCount > maxPerRound
                ? `Continue with the first ${maxPerRound} of ${selectedCount}`
                : `Continue to Add many (${selectedCount})`}
            </Button>
            <Button variant="outline" onClick={() => setStage('results')}>Back to the boxes</Button>
            <Button variant="ghost" onClick={reset}>Start over</Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Next, each pin is checked against the catalog on this device, and you choose what to do with it: add it
            to your collection or wishlist, or submit it as a new catalog pin for review. Nothing is uploaded until
            you tap Add all there.
            {selectedCount > maxPerRound &&
              ` Pins go ${maxPerRound} at a time (the hourly limit for new pins is 60); this board and its pins stay here for the next round.`}
          </p>
        </div>
      )}
    </div>
  );
}
