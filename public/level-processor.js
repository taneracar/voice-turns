// AudioWorklet: runs on the audio rendering thread, so level measurement never
// competes with React renders. It cuts the mic signal into fixed frames
// (default 20 ms), computes RMS in dBFS and posts one small message per frame.
// The turn logic stays on the main thread where it can be unit tested.

class LevelProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const frameMs = options?.processorOptions?.frameMs ?? 20;
    this.frameSize = Math.max(128, Math.round((sampleRate * frameMs) / 1000));
    this.sum = 0;
    this.count = 0;
    this.frameStart = currentTime;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        if (this.count === 0) this.frameStart = currentTime + i / sampleRate;
        this.sum += channel[i] * channel[i];
        this.count++;
        if (this.count === this.frameSize) {
          const rms = Math.sqrt(this.sum / this.count);
          const db = rms <= 1e-5 ? -100 : Math.max(-100, 20 * Math.log10(rms));
          this.port.postMessage({ db, t: this.frameStart * 1000 });
          this.sum = 0;
          this.count = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("level-processor", LevelProcessor);
