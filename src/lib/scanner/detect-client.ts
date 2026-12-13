// Talks to the Bulk Pin Scanner worker (public/scanner/detect-worker.js).
//
// The worker, and OpenCV.js inside it (~11 MB, ~3.5 MB compressed), load
// only when a scan starts, so no other page downloads them. The browser
// caches OpenCV after the first time. Cancelling stops the worker outright:
// an OpenCV call can't be interrupted part-way.

import type { DetectMethod, DetectResult, DetectStage, Sensitivity } from './types';

const WORKER_URL = '/scanner/detect-worker.js?v=4';

let worker: Worker | null = null;
let nextId = 1;

function getWorker(): Worker {
  if (!worker) worker = new Worker(WORKER_URL);
  return worker;
}

// Stops any running detection; the next one starts a fresh worker
export function stopScanner() {
  worker?.terminate();
  worker = null;
}

export class DetectCancelled extends Error {}

export function detectPins(
  image: ImageData,
  options: { method: DetectMethod; sensitivity: Sensitivity },
  handlers: { onStage?: (stage: DetectStage) => void; signal?: AbortSignal } = {}
): Promise<DetectResult> {
  return new Promise((resolve, reject) => {
    if (handlers.signal?.aborted) return reject(new DetectCancelled());
    const w = getWorker();
    const id = nextId++;

    const cleanup = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      handlers.signal?.removeEventListener('abort', onAbort);
    };
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.id !== id) return;
      if (msg.type === 'progress') handlers.onStage?.(msg.stage);
      else if (msg.type === 'result') {
        cleanup();
        resolve({ boxes: msg.boxes, tooMany: msg.tooMany, info: msg.info, ms: msg.ms });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message || 'Detection failed'));
      }
    };
    // The worker itself failed (e.g. OpenCV could not download)
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      cleanup();
      stopScanner();
      reject(new Error('The scanner could not start. Check your connection and try again.'));
    };
    const onAbort = () => {
      cleanup();
      stopScanner();
      reject(new DetectCancelled());
    };

    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    handlers.signal?.addEventListener('abort', onAbort);

    // Transfer the pixels rather than copying them
    w.postMessage(
      {
        id,
        image: { data: image.data, width: image.width, height: image.height },
        method: options.method,
        sensitivity: options.sensitivity,
      },
      [image.data.buffer]
    );
  });
}
