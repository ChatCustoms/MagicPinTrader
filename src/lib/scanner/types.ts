// Bulk Pin Scanner shared types.
//
// Boxes are stored as fractions (0..1) of the photo as the user sees it
// (after their rotation), so the same box applies to the small working copy
// used for detection and to the full-resolution original used for crops.

// Must match the METHODS names in public/scanner/detect.js
export type DetectMethod = 'board-colour' | 'printed-sheet';
export type Sensitivity = 'fewer' | 'normal' | 'more';

// First one is the default. Each method has its own default sensitivity,
// the one that measured best on the test photos (2026-12-13).
export const DETECT_METHODS: {
  id: DetectMethod;
  label: string;
  hint: string;
  defaultSensitivity: Sensitivity;
}[] = [
  {
    id: 'board-colour',
    label: 'Pin board',
    hint: 'Pins on a plain board: felt, cork, foam or a display board.',
    defaultSensitivity: 'more',
  },
  {
    id: 'printed-sheet',
    label: 'Printed sheet (experimental)',
    hint: 'Pins on a printed checklist or tracker sheet with lines and labels.',
    // Measured 2026-12-13: "fewer" found 18 of 36 single pins on a sheet
    // where "normal" and "more" merged the whole sheet into one box
    defaultSensitivity: 'fewer',
  },
];

export const SENSITIVITIES: { id: Sensitivity; label: string }[] = [
  { id: 'fewer', label: 'Fewer' },
  { id: 'normal', label: 'Normal' },
  { id: 'more', label: 'More' },
];

export type Rotation = 0 | 90 | 180 | 270;

export interface DetectedBox {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number; // 0..1, how pin-like the shape is (not a probability)
  fill?: number; // share of the box the detected shape covers
  // 'large': much bigger than the typical pin in this photo, kept for the
  // user to check (it may be one big pin, or several pins run together)
  flag?: 'large';
  outline?: [number, number][]; // simplified shape, same 0..1 units
}

// Diagnostics from detection, for tuning; not shown as results
export interface DetectInfo {
  board?: [number, number, number]; // board colour found (OpenCV Lab)
  otsu?: number;
  level?: number; // cut-off actually used
  candidates?: number;
  droppedLarge?: number;
}

export interface DetectResult {
  boxes: DetectedBox[];
  tooMany: boolean;
  info?: DetectInfo;
  ms: number;
}

export type DetectStage = 'loading' | 'detecting';
