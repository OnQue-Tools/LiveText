'use strict';
// AI captions audio input: the one open capture, shared by the AI tab's idle preview (meter
// only) and the run, whose Start takes it over on the same device. Opens and closes run one at
// a time; an open that hangs fails after OPEN_TIMEOUT_MS instead of blocking the queue.
// Classic script loaded after capture.js and before ai-controller.js; exposes globalThis.LtAiCapture.
(function () {
  const OPEN_TIMEOUT_MS = 10000;

  // host: { onChunk(chunk), onEnded(), setLevel(peak), isIdle(),
  //         previewDevice() -> deviceId, or null when no preview is wanted,
  //         previewResult(err) -> the preview failed (err) or works (null) }
  function createInput(host) {
    let capture = null;
    let captureDevice = null;
    let captureQueue = Promise.resolve();

    function withCapture(fn) {
      const p = captureQueue.then(fn);
      captureQueue = p.catch(() => {}); // keeps the queue going; the caller handles p's error
      return p;
    }

    function onEnded() {
      capture = null; // LtCapture has already stopped it
      captureDevice = null;
      host.setLevel(0);
      host.onEnded();
    }

    async function openCapture(deviceId) { // only inside withCapture
      if (capture && captureDevice === deviceId) return;
      closeCapture();
      const opening = LtCapture.startCapture({ deviceId, onChunk: host.onChunk, onEnded });
      let timer = null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Audio input did not respond'), { name: 'TimeoutError' })), OPEN_TIMEOUT_MS);
      });
      try {
        capture = await Promise.race([opening, timeout]);
      } catch (err) {
        opening.then((c) => c.stop(), () => {}); // one that opens after the timeout is closed
        throw err;
      } finally {
        clearTimeout(timer);
      }
      captureDevice = deviceId;
    }

    function closeCapture() {
      if (!capture) return;
      capture.stop();
      capture = null;
      captureDevice = null;
      host.setLevel(0);
    }

    // While idle with the AI tab visible, keep a meter-only capture open on the selected device.
    function syncPreview() {
      return withCapture(async () => {
        if (!host.isIdle()) return; // a run owns the capture
        const deviceId = host.previewDevice();
        if (deviceId === null) { closeCapture(); return; }
        try {
          await openCapture(deviceId);
        } catch (err) {
          console.error('[ai] input preview failed', err);
          host.previewResult(err); // Start may still try again
          return;
        }
        host.previewResult(null);
      });
    }

    return {
      open: (deviceId) => withCapture(() => openCapture(deviceId)), // reuses an open capture on the same device
      close: () => withCapture(closeCapture),
      closeNow: closeCapture,
      syncPreview,
    };
  }

  globalThis.LtAiCapture = { createInput, OPEN_TIMEOUT_MS };
})();
