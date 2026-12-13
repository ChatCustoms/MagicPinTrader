// Bulk Pin Scanner: finds individual pins in a photo of a pin board.
//
// Runs inside the scanner's Web Worker (detect-worker.js), on a reduced
// working copy of the photo. It only returns boxes: final crops are cut by
// the page from the original, full-resolution photo.
//
// Plain JavaScript (not bundled) because it is loaded with importScripts.
// Detection methods are registered in METHODS by name. Each method owns
// its sensitivity settings, its mask step (photo -> black/white "this is
// not board" mask) and its clean-up step, so tuning one method can't
// change another. Only the steps after that (contours, size filters,
// de-duplication, reading order) are shared.
// To add a method: write mask(cv, rgba, params, info) -> mask Mat and
// clean(cv, mask, minDim, params) (info: an object for diagnostics), add
// it to METHODS, and add its name to DetectMethod in src/lib/scanner/types.ts.
//
// Every OpenCV Mat is freed in a finally block: OpenCV.js memory is not
// garbage collected.

(function (root) {
  'use strict';

  // Board colour sensitivity. "more" finds smaller/fainter things; "fewer"
  // only keeps strong, larger shapes. maxLevel caps the cut-off (see
  // boardColourMask); a lower cap marks more of the photo as "not board",
  // which finds pins close to the board's colour (tested 2026-12-13: "more"
  // found 36/36 pins on a black board and the most on a felt board, with no
  // added false boxes; the page uses it by default).
  var BOARD_SENSITIVITY = {
    fewer: { minAreaFrac: 0.0015, minContrast: 26, maxLevel: 100 },
    normal: { minAreaFrac: 0.0008, minContrast: 18, maxLevel: 80 },
    more: { minAreaFrac: 0.0004, minContrast: 12, maxLevel: 60 },
  };

  var MAX_AREA_FRAC = 0.2; // one pin never covers a fifth of a board photo
  var MAX_RESULTS = 200;

  // The board colour is taken from the middle of the photo (this share of
  // it each way), where people centre the board: a wall, table or frame
  // around it can be bigger than the board itself.
  var CENTRE = 0.6;

  // Boxes far bigger than the typical pin in the same photo are suspicious:
  // dropped when they look like background (mostly empty), otherwise kept
  // and flagged for the user to check (some pins really are big).
  var LARGE_FACTOR = 6; // times the median box area
  var LARGE_MIN_BOXES = 5; // need this many boxes for a meaningful median
  var EMPTY_FILL = 0.35; // shape covers under this share of its box

  function odd(n) {
    n = Math.max(3, Math.round(n));
    return n % 2 === 0 ? n + 1 : n;
  }

  function freeAll(mats) {
    for (var i = 0; i < mats.length; i++) {
      if (mats[i] && !mats[i].isDeleted()) mats[i].delete();
    }
  }

  // ---- Method: board colour (default) -------------------------------------
  // Finds the most common colour in the middle of the photo (the board),
  // then marks everything that is clearly a different colour. The cut-off
  // is chosen per photo (Otsu) but capped by the sensitivity's maxLevel, so
  // a big dark frame or mat can't push it so high that the pins vanish. Works best on an even board: felt, cork,
  // foam, a plain display. Brightness counts half as much as colour, so soft
  // shadows and uneven light matter less.
  function boardColourMask(cv, rgba, params, info) {
    var rgb = new cv.Mat();
    var blurred = new cv.Mat();
    var lab = new cv.Mat();
    var dist = null;
    var mask = new cv.Mat();
    try {
      cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
      cv.medianBlur(rgb, blurred, 5); // felt texture and sensor noise
      cv.cvtColor(blurred, lab, cv.COLOR_RGB2Lab);

      var data = lab.data;
      var n = lab.rows * lab.cols;

      // Most common colour in the middle of the photo, on a coarse
      // 32x32x32 grid, then averaged exactly
      var cols = lab.cols, rows = lab.rows;
      var x0 = Math.floor(cols * (1 - CENTRE) / 2), x1 = Math.ceil(cols * (1 + CENTRE) / 2);
      var y0 = Math.floor(rows * (1 - CENTRE) / 2), y1 = Math.ceil(rows * (1 + CENTRE) / 2);
      var hist = new Int32Array(32768);
      var i, p, x, y;
      for (y = y0; y < y1; y++) {
        for (x = x0, p = (y * cols + x0) * 3; x < x1; x++, p += 3) {
          hist[((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)]++;
        }
      }
      var best = 0;
      for (i = 1; i < hist.length; i++) if (hist[i] > hist[best]) best = i;
      var sl = 0, sa = 0, sb = 0, count = 0;
      for (y = y0; y < y1; y++) {
        for (x = x0, p = (y * cols + x0) * 3; x < x1; x++, p += 3) {
          if ((((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)) === best) {
            sl += data[p]; sa += data[p + 1]; sb += data[p + 2]; count++;
          }
        }
      }
      var bl = sl / count, ba = sa / count, bb = sb / count;

      // Colour difference from the board, 0..255
      dist = new cv.Mat(lab.rows, lab.cols, cv.CV_8UC1);
      var out = dist.data;
      for (i = 0, p = 0; i < n; i++, p += 3) {
        var dl = (data[p] - bl) * 0.5;
        var da = data[p + 1] - ba;
        var db = data[p + 2] - bb;
        var d = Math.sqrt(dl * dl + da * da + db * db) * 2;
        out[i] = d > 255 ? 255 : d;
      }

      // Otsu picks the split between "board" and "not board" for this photo;
      // the sensitivity floor stops it splitting the board's own texture.
      var otsu = cv.threshold(dist, mask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      var level = Math.min(Math.max(otsu, params.minContrast * 2), params.maxLevel);
      info.board = [Math.round(bl), Math.round(ba), Math.round(bb)];
      info.otsu = Math.round(otsu);
      info.level = Math.round(level);
      cv.threshold(dist, mask, level, 255, cv.THRESH_BINARY);
      return mask;
    } catch (e) {
      mask.delete();
      throw e;
    } finally {
      freeAll([rgb, blurred, lab, dist]);
    }
  }

  // Board colour clean-up: closing fills gaps between parts of a pin
  // (outlines, glitter, cut-outs); opening removes specks.
  function cleanBoardMask(cv, mask, minDim) {
    var k = odd(minDim * 0.006);
    var closeK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(odd(k * 1.5), odd(k * 1.5)));
    var openK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k));
    try {
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, closeK);
      cv.morphologyEx(mask, mask, cv.MORPH_OPEN, openK);
    } finally {
      freeAll([closeK, openK]);
    }
  }

  // ---- Method: printed sheet (experimental) -------------------------------
  // Pins pinned onto a printed checklist or tracker sheet. The paper is the
  // "board", but the sheet's printing (row lines, coloured title bands,
  // labels) is not paper either, and it joins pins and labels into shapes
  // too big to be a pin. So before finding shapes:
  //   1. Long straight runs (a quarter of the photo wide or tall) are found:
  //      lines and bands. No pin on a sheet is that wide.
  //   2. Within each run, only pixels close to that run's own colour are
  //      cleared, so a pin lying across a band keeps its own (differently
  //      coloured) pixels.
  //   3. A small opening clears what is left of thin text strokes.
  // Kept separate from board colour so its tuning can't affect that method.

  // Cut-off is a fixed colour difference from the paper (Otsu is unreliable
  // here: dark mats and ink pull it around).
  var PRINTED_SENSITIVITY = {
    fewer: { minAreaFrac: 0.0015, level: 60 },
    normal: { minAreaFrac: 0.0008, level: 44 },
    more: { minAreaFrac: 0.0004, level: 32 },
  };
  var LINE_FRACTION = 0.25; // a run this share of the photo is printing
  var LINE_COLOUR_TOL = 40; // same units as the colour difference above

  function printedSheetMask(cv, rgba, params, info) {
    var rgb = new cv.Mat();
    var blurred = new cv.Mat();
    var lab = new cv.Mat();
    var mask = null;
    var hLines = new cv.Mat();
    var vLines = new cv.Mat();
    var lines = new cv.Mat();
    var near = new cv.Mat();
    var labels = new cv.Mat();
    var stats = new cv.Mat();
    var centroids = new cv.Mat();
    var hK = null, vK = null, nearK = null;
    try {
      cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
      cv.medianBlur(rgb, blurred, 3); // light: keeps thin pin details
      cv.cvtColor(blurred, lab, cv.COLOR_RGB2Lab);
      var data = lab.data;
      var cols = lab.cols, rows = lab.rows, n = cols * rows;

      // Paper colour: most common colour in the middle of the photo
      var x0 = Math.floor(cols * (1 - CENTRE) / 2), x1 = Math.ceil(cols * (1 + CENTRE) / 2);
      var y0 = Math.floor(rows * (1 - CENTRE) / 2), y1 = Math.ceil(rows * (1 + CENTRE) / 2);
      var hist = new Int32Array(32768);
      var i, p, x, y, key;
      for (y = y0; y < y1; y++) {
        for (x = x0, p = (y * cols + x0) * 3; x < x1; x++, p += 3) {
          hist[((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)]++;
        }
      }
      var best = 0;
      for (i = 1; i < hist.length; i++) if (hist[i] > hist[best]) best = i;
      var sl = 0, sa = 0, sb = 0, count = 0;
      for (y = y0; y < y1; y++) {
        for (x = x0, p = (y * cols + x0) * 3; x < x1; x++, p += 3) {
          key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3);
          if (key === best) { sl += data[p]; sa += data[p + 1]; sb += data[p + 2]; count++; }
        }
      }
      var pl = sl / count, pa = sa / count, pb = sb / count;
      info.board = [Math.round(pl), Math.round(pa), Math.round(pb)];
      info.level = params.level;

      // Not paper: colour difference above the cut-off (brightness counts half)
      mask = new cv.Mat(rows, cols, cv.CV_8UC1);
      var m = mask.data;
      for (i = 0, p = 0; i < n; i++, p += 3) {
        var dl = (data[p] - pl) * 0.5, da = data[p + 1] - pa, db = data[p + 2] - pb;
        m[i] = Math.sqrt(dl * dl + da * da + db * db) * 2 > params.level ? 255 : 0;
      }

      // 1. Long horizontal and vertical runs: printed lines and bands
      hK = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(Math.max(15, Math.round(cols * LINE_FRACTION)), 1));
      vK = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(1, Math.max(15, Math.round(rows * LINE_FRACTION))));
      cv.morphologyEx(mask, hLines, cv.MORPH_OPEN, hK);
      cv.morphologyEx(mask, vLines, cv.MORPH_OPEN, vK);
      cv.bitwise_or(hLines, vLines, lines);
      // ...plus a few pixels around them (soft, anti-aliased edges of the ink)
      nearK = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
      cv.dilate(lines, near, nearK);

      // 2. Each run's own colour (average over its core pixels), then clear
      // only the pixels of that colour
      var runs = cv.connectedComponentsWithStats(near, labels, stats, centroids, 8, cv.CV_32S);
      info.lines = runs - 1;
      if (runs > 1) {
        var lab32 = labels.data32S, core = lines.data;
        var sumL = new Float64Array(runs), sumA = new Float64Array(runs), sumB = new Float64Array(runs), num = new Float64Array(runs);
        for (i = 0, p = 0; i < n; i++, p += 3) {
          if (core[i] && lab32[i] > 0) {
            var c = lab32[i];
            sumL[c] += data[p]; sumA[c] += data[p + 1]; sumB[c] += data[p + 2]; num[c]++;
          }
        }
        var cleared = 0;
        for (i = 0, p = 0; i < n; i++, p += 3) {
          var r = lab32[i];
          if (r > 0 && m[i] && num[r] > 0) {
            var el = (data[p] - sumL[r] / num[r]) * 0.5;
            var ea = data[p + 1] - sumA[r] / num[r];
            var eb = data[p + 2] - sumB[r] / num[r];
            if (Math.sqrt(el * el + ea * ea + eb * eb) * 2 < LINE_COLOUR_TOL) { m[i] = 0; cleared++; }
          }
        }
        info.linePixelsCleared = cleared;
      }
      return mask;
    } catch (e) {
      if (mask) mask.delete();
      throw e;
    } finally {
      freeAll([rgb, blurred, lab, hLines, vLines, lines, near, labels, stats, centroids, hK, vK, nearK]);
    }
  }

  // Printed sheet clean-up: 3. a small opening first removes thin text
  // strokes and leftover ink edges; then closing joins each pin's parts.
  function cleanPrintedMask(cv, mask, minDim) {
    var k = odd(minDim * 0.006);
    var textK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
    var closeK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(odd(k * 1.5), odd(k * 1.5)));
    var openK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k));
    try {
      cv.morphologyEx(mask, mask, cv.MORPH_OPEN, textK);
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, closeK);
      cv.morphologyEx(mask, mask, cv.MORPH_OPEN, openK);
    } finally {
      freeAll([textK, closeK, openK]);
    }
  }

  var METHODS = {
    'board-colour': { mask: boardColourMask, clean: cleanBoardMask, sensitivity: BOARD_SENSITIVITY },
    'printed-sheet': { mask: printedSheetMask, clean: cleanPrintedMask, sensitivity: PRINTED_SENSITIVITY },
  };

  // ---- Shared steps --------------------------------------------------------

  function candidates(cv, mask, params) {
    var contours = new cv.MatVector();
    var hierarchy = new cv.Mat();
    var found = [];
    var W = mask.cols, H = mask.rows, area = W * H;
    try {
      cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      var minArea = area * params.minAreaFrac;
      var maxArea = area * MAX_AREA_FRAC;
      for (var i = 0; i < contours.size(); i++) {
        var c = contours.get(i);
        var hull = new cv.Mat();
        var poly = new cv.Mat();
        try {
          var a = cv.contourArea(c);
          var r = cv.boundingRect(c);
          var boxArea = r.width * r.height;
          if (boxArea < minArea || boxArea > maxArea) continue;

          // Big shapes touching the photo edge are background (table,
          // board edge), not pins
          var touches = r.x <= 1 || r.y <= 1 || r.x + r.width >= W - 1 || r.y + r.height >= H - 1;
          if (touches && boxArea > area * 0.02) continue;

          // Long thin lines: board edges, ribbons, lanyard cords
          var aspect = Math.max(r.width, r.height) / Math.max(1, Math.min(r.width, r.height));
          if (aspect > 6) continue;

          cv.convexHull(c, hull, false, true);
          var hullArea = cv.contourArea(hull);
          var solidity = hullArea > 0 ? a / hullArea : 0;
          if (solidity < 0.3) continue; // stringy noise

          // Outline for later tighter crops, simplified to a few points
          cv.approxPolyDP(c, poly, 0.01 * cv.arcLength(c, true), true);
          var outline = [];
          for (var j = 0; j < poly.rows; j++) {
            outline.push([poly.data32S[j * 2] / W, poly.data32S[j * 2 + 1] / H]);
          }

          // Higher for solid, compact shapes of a reasonable size
          var fill = a / boxArea;
          var score = Math.min(1, 0.5 * solidity + 0.3 * fill + 0.2 * Math.min(1, aspect <= 3 ? 1 : 3 / aspect));
          found.push({
            x: r.x / W, y: r.y / H, w: r.width / W, h: r.height / H,
            score: Math.round(score * 100) / 100,
            fill: Math.round(fill * 100) / 100,
            outline: outline,
          });
        } finally {
          freeAll([c, hull, poly]);
        }
      }
    } finally {
      freeAll([contours, hierarchy]);
    }
    return found;
  }

  function overlap(a, b) {
    var x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    var y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return x * y;
  }

  // Oversized boxes: compared with the median box of this photo. Mostly
  // empty ones are background (felt edges, shadows, printed bands) and are
  // dropped; solid ones may be big pins and are kept with flag 'large'.
  function classifyLarge(boxes, info) {
    info.droppedLarge = 0;
    if (boxes.length < LARGE_MIN_BOXES) return boxes;
    var typical = median(boxes.map(function (b) { return b.w * b.h; }));
    return boxes.filter(function (b) {
      if (b.w * b.h <= typical * LARGE_FACTOR) return true;
      if (b.fill < EMPTY_FILL) { info.droppedLarge++; return false; }
      b.flag = 'large';
      return true;
    });
  }

  // Drops boxes that sit mostly inside a bigger one and near-duplicates,
  // keeping the bigger box. A flagged (uncertain) box never hides other
  // boxes: it is only added if it doesn't duplicate one already kept.
  function dedupe(boxes) {
    var bySize = function (a, b) { return b.w * b.h - a.w * a.h; };
    var sure = boxes.filter(function (b) { return !b.flag; }).sort(bySize);
    var unsure = boxes.filter(function (b) { return b.flag; }).sort(bySize);
    var kept = [];
    function isDup(b) {
      var bArea = b.w * b.h;
      for (var j = 0; j < kept.length; j++) {
        var k = kept[j];
        var o = overlap(b, k);
        var iou = o / (bArea + k.w * k.h - o);
        if (o / bArea > 0.8 || iou > 0.5) return true;
      }
      return false;
    }
    sure.forEach(function (b) { if (!isDup(b)) kept.push(b); });
    unsure.forEach(function (b) { if (!isDup(b)) kept.push(b); });
    return kept;
  }

  // Reading order: top to bottom in rows, left to right within a row
  function readingOrder(boxes) {
    if (boxes.length === 0) return boxes;
    var rowTol = Math.max(0.02, median(boxes.map(function (b) { return b.h; })) * 0.5);
    boxes.sort(function (a, b) { return (a.y + a.h / 2) - (b.y + b.h / 2); });
    var rows = [], row = [boxes[0]], rowY = boxes[0].y + boxes[0].h / 2;
    for (var i = 1; i < boxes.length; i++) {
      var cy = boxes[i].y + boxes[i].h / 2;
      if (cy - rowY > rowTol) { rows.push(row); row = [boxes[i]]; rowY = cy; }
      else row.push(boxes[i]);
    }
    rows.push(row);
    var out = [];
    rows.forEach(function (r) {
      r.sort(function (a, b) { return a.x - b.x; });
      out.push.apply(out, r);
    });
    return out;
  }

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    return s.length ? s[Math.floor(s.length / 2)] : 0;
  }

  // image: { data: Uint8ClampedArray (RGBA), width, height }
  // options: { method: 'board-colour' | 'printed-sheet', sensitivity: 'fewer' | 'normal' | 'more' }
  // Returns { boxes, tooMany, info } with box coordinates as fractions (0..1)
  // of the image, so they apply to the full-resolution photo unchanged.
  // info holds diagnostics (board colour, thresholds, boxes dropped).
  function detect(cv, image, options) {
    var method = METHODS[options.method];
    if (!method) throw new Error('Unknown detection method: ' + options.method);
    var params = method.sensitivity[options.sensitivity] || method.sensitivity.normal;
    var info = {};

    var rgba = cv.matFromImageData(image);
    var mask = null;
    try {
      mask = method.mask(cv, rgba, params, info);
      method.clean(cv, mask, Math.min(image.width, image.height), params);
      var found = candidates(cv, mask, params);
      info.candidates = found.length;
      var boxes = readingOrder(dedupe(classifyLarge(found, info)));
      var tooMany = boxes.length > MAX_RESULTS;
      if (tooMany) {
        boxes.sort(function (a, b) { return b.score - a.score; });
        boxes = readingOrder(boxes.slice(0, MAX_RESULTS));
      }
      return { boxes: boxes, tooMany: tooMany, info: info };
    } finally {
      freeAll([rgba, mask]);
    }
  }

  root.MPTScanner = { detect: detect, methods: Object.keys(METHODS) };
})(typeof self !== 'undefined' ? self : globalThis);
