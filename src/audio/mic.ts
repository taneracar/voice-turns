/**
 * Real browser audio: microphone in through an AudioWorklet, and a stand-in
 * assistant voice out. Both sit behind small interfaces so the UI can be
 * tested with fakes and a real-time transport (LiveKit, a WebRTC track) could
 * replace them without touching the turn logic.
 */

export interface Frame {
  db: number;
  /** Frame start on the AudioContext clock, in ms. */
  t: number;
}

export interface MicCallbacks {
  onFrame: (f: Frame) => void;
  /** The track ended: device unplugged, permission revoked, or OS took it. */
  onEnded: () => void;
}

export interface MicSession {
  deviceLabel: string;
  /** Current AudioContext time in ms, the same clock frames are stamped with. */
  now: () => number;
  playReply: (durationMs: number) => ReplyPlayback;
  stop: () => void;
}

export interface ReplyPlayback {
  done: Promise<void>;
  /** Fade out and stop; resolves with the AudioContext time (ms) the output reached silence. */
  cut: () => number;
}

export interface MicOptions {
  deviceId?: string;
  frameMs: number;
}

export type OpenMic = (cb: MicCallbacks, opts: MicOptions) => Promise<MicSession>;

export class MicError extends Error {
  constructor(
    message: string,
    readonly kind: "denied" | "notFound" | "busy" | "unsupported",
  ) {
    super(message);
  }
}

export function describeGetUserMediaError(err: unknown): MicError {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new MicError("Microphone access was blocked. Allow it in the browser's site settings, then try again.", "denied");
    case "NotFoundError":
    case "OverconstrainedError":
      return new MicError("No microphone was found. Plug one in or pick another input.", "notFound");
    case "NotReadableError":
    case "AbortError":
      return new MicError("The microphone is in use by another app or could not be started.", "busy");
    default:
      if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        return new MicError("This browser can't capture audio here (it needs HTTPS or localhost).", "unsupported");
      }
      return new MicError(`The microphone could not be started${name ? ` (${name})` : ""}.`, "unsupported");
  }
}

export const openBrowserMic: OpenMic = async (cb, { deviceId, frameMs }) => {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") {
    throw describeGetUserMediaError(null);
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        // Echo cancellation is what makes barge-in possible on speakers: the
        // mic hears the user, not the assistant's own voice.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
  } catch (err) {
    throw describeGetUserMediaError(err);
  }

  const ctx = new AudioContext({ latencyHint: "interactive" });
  try {
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}level-processor.js`);
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    throw err;
  }
  if (ctx.state === "suspended") await ctx.resume();

  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "level-processor", { processorOptions: { frameMs } });
  node.port.onmessage = (e: MessageEvent<Frame>) => cb.onFrame(e.data);
  source.connect(node);
  // Keep the worklet pulled by the graph without playing the mic back.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);

  const [track] = stream.getAudioTracks();
  let stopped = false;
  track.addEventListener("ended", () => {
    if (!stopped) cb.onEnded();
  });

  return {
    deviceLabel: track.label || "Microphone",
    now: () => ctx.currentTime * 1000,
    playReply: (durationMs) => playStandInVoice(ctx, durationMs),
    stop: () => {
      stopped = true;
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
};

export const FADE_MS = 30;

/**
 * A stand-in for the assistant's voice (no TTS or model is involved): a
 * voiced tone with a syllable-rate envelope, so it sounds like speech rhythm
 * and exercises the same output path a real reply track would.
 */
export function playStandInVoice(ctx: AudioContext, durationMs: number): ReplyPlayback {
  const start = ctx.currentTime;
  const end = start + durationMs / 1000;
  const out = ctx.createGain();
  out.gain.value = 0.18;
  out.connect(ctx.destination);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0, start);
  // ~4 syllables per second with small gaps between "words".
  for (let s = start; s < end - 0.12; s += 0.25) {
    const gap = Math.round((s - start) / 0.25) % 5 === 4;
    env.gain.setValueAtTime(0, s);
    env.gain.linearRampToValueAtTime(gap ? 0 : 1, s + 0.05);
    env.gain.linearRampToValueAtTime(gap ? 0 : 0.35, s + 0.2);
  }
  env.gain.linearRampToValueAtTime(0, end);
  env.connect(out);

  const voice = ctx.createOscillator();
  voice.type = "sawtooth";
  voice.frequency.setValueAtTime(150, start);
  voice.frequency.linearRampToValueAtTime(120, end);
  const formant = ctx.createBiquadFilter();
  formant.type = "bandpass";
  formant.frequency.value = 800;
  formant.Q.value = 1.2;
  voice.connect(formant).connect(env);
  voice.start(start);
  voice.stop(end + 0.05);

  let resolveDone!: () => void;
  const done = new Promise<void>((r) => (resolveDone = r));
  let finished = false;
  voice.onended = () => {
    finished = true;
    out.disconnect();
    resolveDone();
  };

  return {
    done,
    cut: () => {
      const now = ctx.currentTime;
      if (finished) return now * 1000;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + FADE_MS / 1000);
      try {
        voice.stop(now + FADE_MS / 1000 + 0.01);
      } catch {
        /* already stopped */
      }
      return now * 1000 + FADE_MS;
    },
  };
}
