/**
 * Turn detector: decides from per-frame loudness when the user starts talking,
 * pauses, finishes their turn, or talks over the assistant (barge-in).
 *
 * It is a pure function of the frames it is fed, so it is tested with
 * synthetic frame sequences and runs unchanged on real microphone frames
 * coming from the AudioWorklet.
 *
 * Model:
 * - An adaptive noise floor follows the room: it drops quickly to quieter
 *   frames and creeps up slowly (riseDbPerSec), so a fan turning on is
 *   absorbed in a few seconds but speech is not. It is frozen while the user
 *   is speaking.
 * - Speech starts when frames stay above floor + startMarginDb (and above an
 *   absolute minimum) for minSpeechMs. The event is backdated to the first
 *   loud frame, so the timeline shows the real onset.
 * - Hysteresis: once speaking, the level only has to stay above
 *   floor + stopMarginDb, so a soft syllable does not split the turn.
 * - A pause (speechEnd) is reported after hangoverMs below that threshold;
 *   the turn ends (turnEnd) only after endOfTurnMs of silence. Speech inside
 *   that window resumes the same turn.
 * - While the assistant is speaking, the mic also hears the assistant (echo
 *   cancellation is never perfect), so barge-in needs a louder and longer
 *   run: + bargeInExtraDb above the start threshold, for bargeInMinMs.
 */

export interface DetectorConfig {
  frameMs: number;
  startMarginDb: number;
  stopMarginDb: number;
  absoluteMinDb: number;
  minSpeechMs: number;
  hangoverMs: number;
  endOfTurnMs: number;
  riseDbPerSec: number;
  bargeInExtraDb: number;
  bargeInMinMs: number;
}

export const DEFAULT_CONFIG: DetectorConfig = {
  frameMs: 20,
  startMarginDb: 12,
  stopMarginDb: 6,
  absoluteMinDb: -55,
  minSpeechMs: 120,
  hangoverMs: 200,
  endOfTurnMs: 700,
  riseDbPerSec: 1.5,
  bargeInExtraDb: 6,
  bargeInMinMs: 250,
};

export type DetectorMode = "listening" | "assistantSpeaking";

export type TurnEvent =
  | { type: "speechStart"; t: number }
  | { type: "speechEnd"; t: number }
  | { type: "turnEnd"; t: number }
  | { type: "bargeIn"; t: number };

export interface DetectorSnapshot {
  floorDb: number;
  startThresholdDb: number;
  stopThresholdDb: number;
  speaking: boolean;
  inTurn: boolean;
}

export const SILENCE_DB = -100;

export function createTurnDetector(partial: Partial<DetectorConfig> = {}) {
  const cfg: DetectorConfig = { ...DEFAULT_CONFIG, ...partial };
  validate(cfg);

  let floor: number | null = null;
  let speaking = false;
  let inTurn = false;
  let mode: DetectorMode = "listening";
  let loudRunStart: number | null = null;
  let quietRunStart: number | null = null;
  let pauseReported = false;

  const startThreshold = () => {
    const extra = mode === "assistantSpeaking" ? cfg.bargeInExtraDb : 0;
    return Math.max((floor ?? SILENCE_DB) + cfg.startMarginDb + extra, cfg.absoluteMinDb + extra);
  };
  const stopThreshold = () => Math.max((floor ?? SILENCE_DB) + cfg.stopMarginDb, cfg.absoluteMinDb - 6);

  function updateFloor(db: number) {
    if (floor === null) {
      floor = db;
      return;
    }
    if (db < floor) {
      // Fall quickly toward quieter frames.
      floor = floor + (db - floor) * 0.5;
    } else {
      floor = Math.min(db, floor + (cfg.riseDbPerSec * cfg.frameMs) / 1000);
    }
  }

  /**
   * Feed one frame. `db` is the frame's RMS level in dBFS, `t` the frame's
   * start time in ms. Frames must arrive in time order.
   */
  function push(db: number, t: number): TurnEvent[] {
    if (!Number.isFinite(db)) db = SILENCE_DB;
    const events: TurnEvent[] = [];

    if (!speaking) {
      const loud = floor !== null && db >= startThreshold();
      if (loud) {
        loudRunStart ??= t;
        const need = mode === "assistantSpeaking" ? cfg.bargeInMinMs : cfg.minSpeechMs;
        if (t + cfg.frameMs - loudRunStart >= need) {
          speaking = true;
          quietRunStart = null;
          pauseReported = false;
          if (mode === "assistantSpeaking") {
            events.push({ type: "bargeIn", t: loudRunStart });
            mode = "listening";
            inTurn = true;
          } else if (!inTurn) {
            events.push({ type: "speechStart", t: loudRunStart });
            inTurn = true;
          } else {
            // Resumed inside the same turn after a pause.
            events.push({ type: "speechStart", t: loudRunStart });
          }
          loudRunStart = null;
        }
      } else {
        loudRunStart = null;
        updateFloor(db);
        if (inTurn && quietRunStart !== null && t + cfg.frameMs - quietRunStart >= cfg.endOfTurnMs) {
          events.push({ type: "turnEnd", t: t + cfg.frameMs });
          inTurn = false;
          quietRunStart = null;
        }
      }
      return events;
    }

    // Speaking: hysteresis on the lower threshold, floor frozen.
    if (db >= stopThreshold()) {
      quietRunStart = null;
      return events;
    }
    quietRunStart ??= t;
    if (!pauseReported && t + cfg.frameMs - quietRunStart >= cfg.hangoverMs) {
      events.push({ type: "speechEnd", t: quietRunStart });
      pauseReported = true;
      speaking = false;
    }
    return events;
  }

  function setMode(next: DetectorMode) {
    if (next === mode) return;
    mode = next;
    loudRunStart = null;
    if (next === "assistantSpeaking") {
      // The user's turn is over once the assistant talks; anything loud from
      // here on must qualify as a barge-in.
      speaking = false;
      inTurn = false;
      quietRunStart = null;
    }
  }

  function snapshot(): DetectorSnapshot {
    return {
      floorDb: floor ?? SILENCE_DB,
      startThresholdDb: startThreshold(),
      stopThresholdDb: stopThreshold(),
      speaking,
      inTurn,
    };
  }

  function reset() {
    floor = null;
    speaking = false;
    inTurn = false;
    mode = "listening";
    loudRunStart = null;
    quietRunStart = null;
    pauseReported = false;
  }

  return { push, setMode, snapshot, reset, config: cfg };
}

export type TurnDetector = ReturnType<typeof createTurnDetector>;

function validate(c: DetectorConfig) {
  if (c.frameMs <= 0) throw new RangeError("frameMs must be positive");
  if (c.stopMarginDb > c.startMarginDb) throw new RangeError("stopMarginDb must not exceed startMarginDb (hysteresis)");
  if (c.hangoverMs > c.endOfTurnMs) throw new RangeError("hangoverMs must not exceed endOfTurnMs");
  for (const k of ["minSpeechMs", "hangoverMs", "endOfTurnMs", "bargeInMinMs", "riseDbPerSec", "bargeInExtraDb"] as const) {
    if (c[k] < 0) throw new RangeError(`${k} must not be negative`);
  }
}

/** RMS level of a block of samples in dBFS (full scale sine ≈ -3 dBFS). */
export function rmsDb(samples: ArrayLike<number>): number {
  if (samples.length === 0) return SILENCE_DB;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  return rms <= 1e-5 ? SILENCE_DB : Math.max(SILENCE_DB, 20 * Math.log10(rms));
}
