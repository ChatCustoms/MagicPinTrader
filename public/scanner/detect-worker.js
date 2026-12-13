// Bulk Pin Scanner worker: runs OpenCV.js off the main thread so the page
// never freezes. Started by src/lib/scanner/detect-client.ts.
//
// This file and everything it loads get their own, narrower
// Content-Security-Policy (see next.config.ts): OpenCV.js needs
// 'unsafe-eval' when it starts, which the rest of the site never allows.
// The worker has no page access and its policy blocks all network
// requests, so it can only receive pixels and send back boxes.
//
// Messages in:  { id, image: { data, width, height }, method, sensitivity }
// Messages out: { id, type: 'progress', stage }
//               { id, type: 'result', boxes, tooMany, info, ms }
//               { id, type: 'error', message }

/* global importScripts, MPTScanner */
importScripts('/scanner/opencv-4.12.0.js', '/scanner/detect.js?v=4');

// OpenCV's module object has a then() method, so it must never be passed
// to resolve() itself (that calls then() again, endlessly): it is wrapped.
var ready = new Promise(function (resolve, reject) {
  var m = self.cv;
  if (!m) return reject(new Error('OpenCV did not load'));
  if (m.Mat) return resolve({ cv: m });
  m.onRuntimeInitialized = function () { resolve({ cv: m }); };
});

self.onmessage = function (event) {
  var msg = event.data;
  self.postMessage({ id: msg.id, type: 'progress', stage: 'loading' });
  ready
    .then(function (loaded) {
      self.postMessage({ id: msg.id, type: 'progress', stage: 'detecting' });
      var t0 = Date.now();
      var result = MPTScanner.detect(loaded.cv, msg.image, {
        method: msg.method,
        sensitivity: msg.sensitivity,
      });
      self.postMessage({
        id: msg.id, type: 'result', boxes: result.boxes, tooMany: result.tooMany, info: result.info, ms: Date.now() - t0,
      });
    })
    .catch(function (error) {
      self.postMessage({ id: msg.id, type: 'error', message: (error && error.message) || String(error) });
    });
};
