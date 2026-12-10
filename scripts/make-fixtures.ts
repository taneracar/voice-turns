/**
 * Writes the synthetic WAV files Chromium plays as a fake microphone in the
 * Playwright suite (--use-file-for-fake-audio-capture). They are generated,
 * not recorded: "speech" is a voiced 150 Hz harmonic tone with a syllable-rate
 * envelope, "room" is low white noise. Deterministic (seeded) so CI and local
 * runs hear the same thing.
 *
 *   node scripts/make-fixtures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 48_000;
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "e2e", "fixtures");

type Seg = { kind: "room" | "speech" | "click"; ms: number; gain?: number };

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function render(segs: Seg[], seed = 7): Float32Array {
  const total = segs.reduce((n, s) => n + Math.round((s.ms * RATE) / 1000), 0);
  const buf = new Float32Array(total);
  const rand = rng(seed);
  let i = 0;
  for (const s of segs) {
    const n = Math.round((s.ms * RATE) / 1000);
    for (let k = 0; k < n; k++, i++) {
      const t = k / RATE;
      // Room tone: white noise around -60 dBFS RMS (uniform ±0.0017).
      let x = (rand() * 2 - 1) * 0.0017;
      if (s.kind === "speech") {
        const env = 0.6 + 0.4 * Math.abs(Math.sin(2 * Math.PI * 2 * t));
        let v = 0;
        for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * 150 * h * t) / h;
        x += (s.gain ?? 0.12) * env * v;
      } else if (s.kind === "click" && k < RATE * 0.03) {
        x += (rand() * 2 - 1) * 0.5;
      }
      buf[i] = x;
    }
  }
  return buf;
}

function wav(samples: Float32Array): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export const FIXTURES: Record<string, Seg[]> = {
  // A turn with a pause inside it, a reply, a talk-over, and a second reply that plays out.
  conversation: [
    { kind: "room", ms: 1500 },
    { kind: "speech", ms: 600 },
    { kind: "room", ms: 350 },
    { kind: "speech", ms: 650 },
    { kind: "room", ms: 1900 },
    { kind: "speech", ms: 800, gain: 0.25 },
    { kind: "room", ms: 8200 },
  ],
  // Only room tone and short clicks: nothing should count as a turn.
  clicks: [
    { kind: "room", ms: 1500 },
    { kind: "click", ms: 700 },
    { kind: "click", ms: 900 },
    { kind: "click", ms: 600 },
    { kind: "room", ms: 3000 },
  ],
};

mkdirSync(out, { recursive: true });
for (const [name, segs] of Object.entries(FIXTURES)) {
  writeFileSync(join(out, `${name}.wav`), wav(render(segs)));
  console.log(`wrote e2e/fixtures/${name}.wav`);
}
