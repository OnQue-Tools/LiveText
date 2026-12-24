'use strict';
// AudioWorklet processor: feeds input blocks to the chunker and posts each chunk to the main thread.
// Runs in AudioWorkletGlobalScope; ai/audio-chunker.js is loaded first and provides LtAudioChunker.
class LtCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // `sampleRate` is a global of the worklet scope.
    this.chunker = globalThis.LtAudioChunker.createChunker({ sampleRate });
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true; // no data yet
    for (const chunk of this.chunker.push(channels)) {
      this.port.postMessage({ samples: chunk.samples, peak: chunk.peak }, [chunk.samples.buffer]);
    }
    return true;
  }
}

registerProcessor('lt-capture', LtCaptureProcessor);
