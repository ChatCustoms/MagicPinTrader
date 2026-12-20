// Browser-only photo matching model (CLIP vision, via transformers.js).
//
// Computes a pin photo's fingerprint on the device; photos are never sent
// for analysis. Steps mirror the matching test that ran on iPhone and
// Samsung: shrink to 512px JPEG (quality 0.85), CLIP ViT-B/32 vision model
// quantized to q8, unit-length output.
//
// The library (~1 MB of JS) is loaded only when matching is used. The model
// file (~89 MB) downloads from Hugging Face on first use and is then cached
// by the browser. The ONNX runtime is served from this site (/ort/, copied
// by scripts/copy-ort.mjs) so the Content-Security-Policy stays strict.

import { CENTRE_FRACTION, FINGERPRINT_MODEL } from './fingerprint';

const MODEL_REPO = 'Xenova/clip-vit-base-patch32';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Matcher {
  processor: any;
  model: any;
  RawImage: any;
}

export type ProgressFn = (fraction: number) => void;

let loading: Promise<Matcher> | null = null;
let progressListener: ProgressFn | undefined;

// Loads the model once per page; later calls reuse it. onProgress receives
// 0..1 while files download (nothing is reported when they come from cache).
export function loadMatcher(onProgress?: ProgressFn): Promise<Matcher> {
  progressListener = onProgress;
  if (!loading) {
    loading = (async () => {
      const t = await import('@huggingface/transformers');
      t.env.allowLocalModels = false;
      // Load the runtime straight from /ort/ (no blob: scripts needed)
      t.env.useWasmCache = false;
      const onnx = t.env.backends.onnx as any;
      onnx.wasm.wasmPaths = {
        mjs: '/ort/ort-wasm-simd-threaded.mjs',
        wasm: '/ort/ort-wasm-simd-threaded.wasm',
      };

      const files = new Map<string, { loaded: number; total: number }>();
      const progress_callback = (p: any) => {
        if (p?.status !== 'progress' || !p.total) return;
        files.set(p.file, { loaded: p.loaded, total: p.total });
        let loaded = 0;
        let total = 0;
        files.forEach((f) => {
          loaded += f.loaded;
          total += f.total;
        });
        progressListener?.(total ? loaded / total : 0);
      };

      const processor = await t.AutoProcessor.from_pretrained(MODEL_REPO, { progress_callback });
      const model = await t.CLIPVisionModelWithProjection.from_pretrained(MODEL_REPO, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback,
      });
      return { processor, model, RawImage: t.RawImage };
    })().catch((error) => {
      loading = null; // allow a retry, e.g. after the network comes back
      throw error;
    });
  }
  return loading;
}

// Same resize as the matching test: longest side 512px, JPEG at 0.85.
// With fraction < 1, only the centre of the photo is used (see CENTRE_FRACTION).
async function shrinkTo512(source: Blob, fraction = 1): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const sw = Math.max(1, Math.round(img.naturalWidth * fraction));
    const sh = Math.max(1, Math.round(img.naturalHeight * fraction));
    const sx = Math.round((img.naturalWidth - sw) / 2);
    const sy = Math.round((img.naturalHeight - sh) / 2);
    const scale = Math.min(1, 512 / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    canvas.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo'))), 'image/jpeg', 0.85)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The fingerprint of a photo: 512 numbers, unit length
export async function fingerprint(photo: Blob, fraction = 1): Promise<number[]> {
  const { processor, model, RawImage } = await loadMatcher(progressListener);
  const image = await RawImage.fromBlob(await shrinkTo512(photo, fraction));
  const output = await model(await processor(image));
  const v = Array.from(output.image_embeds.data as Float32Array);
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

// The fingerprint of just the centre of a photo, saved with catalog photos
export const centreFingerprint = (photo: Blob) => fingerprint(photo, CENTRE_FRACTION);

// Fingerprints catalog photos that don't have one yet and saves them.
// Returns how many were saved; failures are skipped (it can be re-run).
export async function fingerprintPinPhotos(
  pinId: string,
  photos: { id: string; url: string }[],
  onProgress?: ProgressFn
): Promise<{ saved: number; failed: number }> {
  let saved = 0;
  let failed = 0;
  await loadMatcher(onProgress);
  for (const photo of photos) {
    try {
      const res = await fetch(photo.url);
      if (!res.ok) throw new Error('download failed');
      const blob = await res.blob();
      const embedding = await fingerprint(blob);
      const centre = await centreFingerprint(blob);
      const post = await fetch(`/api/pins/${pinId}/fingerprints`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoId: photo.id, embedding, centre, model: FINGERPRINT_MODEL }),
      });
      if (!post.ok) throw new Error('save failed');
      saved++;
    } catch {
      failed++;
    }
  }
  return { saved, failed };
}
