'use strict';
// Renderer audio capture: microphone -> AudioWorklet -> 100 ms mono chunks at the device's own rate.
// Classic script; exposes globalThis.LtCapture. Not wired to the engine here (see the control window).
(function () {
  async function listInputs() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d) => ({ deviceId: d.deviceId, label: d.label }));
  }

  async function startCapture({ deviceId, onChunk, onEnded }) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    let ctx = null;
    let source = null;
    let node = null;
    let sink = null;
    let stopped = false;

    function stop() {
      if (stopped) return;
      stopped = true;
      for (const t of stream.getTracks()) {
        t.onended = null;
        t.stop();
      }
      if (node) {
        node.port.onmessage = null;
        try { node.disconnect(); } catch (e) { /* already disconnected */ }
      }
      if (source) try { source.disconnect(); } catch (e) { /* already disconnected */ }
      if (sink) try { sink.disconnect(); } catch (e) { /* already disconnected */ }
      if (ctx) ctx.close().catch(() => {});
    }

    try {
      ctx = new AudioContext();
      // A context created without a user gesture (a hotkey, MIDI, the idle preview) may start
      // suspended. Not awaited: resume() can wait for a gesture, and capture must not hang on it.
      ctx.resume().catch(() => {});
      await ctx.audioWorklet.addModule('ai/audio-chunker.js');
      await ctx.audioWorklet.addModule('ai/capture-worklet.js');
      const sampleRate = ctx.sampleRate;
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, 'lt-capture', { numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (e) => {
        if (!stopped) onChunk({ samples: e.data.samples, sampleRate, peak: e.data.peak });
      };
      // A silent sink keeps the graph pulled without playing anything.
      sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
      const track = stream.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          if (stopped) return;
          stop();
          if (onEnded) onEnded();
        };
      }
      return { stop, sampleRate };
    } catch (err) {
      stop();
      throw err;
    }
  }

  globalThis.LtCapture = { listInputs, startCapture };
})();
