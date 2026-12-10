import { describe, expect, it } from "vitest";
import { createTurnDetector, rmsDb, type DetectorConfig, type TurnEvent } from "./turnDetector";

// Synthetic frame sequences (not recordings): [dBFS, duration ms] segments.
type Seg = [db: number, ms: number];
const ROOM = -60;
const VOICE = -25;

function run(segs: Seg[], cfg: Partial<DetectorConfig> = {}, det = createTurnDetector(cfg), startT = 0) {
  const events: TurnEvent[] = [];
  let t = startT;
  for (const [db, ms] of segs) {
    for (let i = 0; i < ms / det.config.frameMs; i++) {
      events.push(...det.push(db, t));
      t += det.config.frameMs;
    }
  }
  return { events, det, t };
}
const types = (e: TurnEvent[]) => e.map((x) => x.type);

describe("turn detector", () => {
  it("finds one turn in room noise → speech → silence, with the onset backdated", () => {
    const { events } = run([
      [ROOM, 1000],
      [VOICE, 1200],
      [ROOM, 1000],
    ]);
    expect(types(events)).toEqual(["speechStart", "speechEnd", "turnEnd"]);
    expect(events[0].t).toBe(1000);
    expect(events[1].t).toBe(2200);
    // turnEnd fires once endOfTurnMs (700) of silence has passed.
    expect(events[2].t).toBe(2900);
  });

  it("ignores a click shorter than minSpeechMs", () => {
    const { events } = run([
      [ROOM, 1000],
      [VOICE, 80],
      [ROOM, 1000],
    ]);
    expect(events).toEqual([]);
  });

  it("a pause shorter than endOfTurnMs keeps the same turn open", () => {
    const { events } = run([
      [ROOM, 1000],
      [VOICE, 600],
      [ROOM, 400],
      [VOICE, 600],
      [ROOM, 1000],
    ]);
    expect(types(events)).toEqual(["speechStart", "speechEnd", "speechStart", "speechEnd", "turnEnd"]);
    expect(events.filter((e) => e.type === "turnEnd")).toHaveLength(1);
  });

  it("a gap shorter than the hangover is not even a pause", () => {
    const { events } = run([
      [ROOM, 1000],
      [VOICE, 500],
      [ROOM, 100],
      [VOICE, 500],
      [ROOM, 1000],
    ]);
    expect(types(events)).toEqual(["speechStart", "speechEnd", "turnEnd"]);
  });

  it("hysteresis: a soft stretch between the stop and start thresholds stays speech", () => {
    // floor -60 → start at -48, stop at -54. -51 is soft but still talking.
    const { events } = run([
      [ROOM, 1000],
      [VOICE, 300],
      [-51, 900],
      [ROOM, 1000],
    ]);
    expect(types(events)).toEqual(["speechStart", "speechEnd", "turnEnd"]);
    expect(events[1].t).toBe(2200);
  });

  it("the same soft level does not start speech on its own", () => {
    const { events } = run([
      [ROOM, 1000],
      [-51, 2000],
    ]);
    expect(events).toEqual([]);
  });

  it("adapts to a louder room so a fan turning on is not a turn", () => {
    const { events, det } = run([
      [ROOM, 1000],
      // A fan comes on 10 dB louder: under the 12 dB start margin, never starts speech.
      [-50, 20_000],
    ]);
    expect(events).toEqual([]);
    expect(det.snapshot().floorDb).toBeCloseTo(-50, 0);
  });

  it("after adapting to a noisy room, speech must clear the new floor", () => {
    const { det } = run([[-40, 30_000]]);
    expect(det.snapshot().startThresholdDb).toBeCloseTo(-28, 0);
    const quiet = run([[-32, 1000]], {}, det, 30_000);
    expect(quiet.events).toEqual([]);
    const loud = run([[-20, 500]], {}, det, 31_000);
    expect(types(loud.events)).toEqual(["speechStart"]);
  });

  it("drops quickly when the room gets quieter", () => {
    const { det } = run([
      [-40, 1000],
      [-65, 200],
    ]);
    expect(det.snapshot().floorDb).toBeLessThan(-64);
  });

  it("freezes the floor while the user talks, so a long sentence does not raise it", () => {
    const { det } = run([
      [ROOM, 1000],
      [VOICE, 10_000],
    ]);
    expect(det.snapshot().floorDb).toBeCloseTo(ROOM, 0);
    expect(det.snapshot().speaking).toBe(true);
  });

  it("never starts speech below the absolute minimum, even in a silent room", () => {
    const { events } = run([
      [-95, 1000],
      [-60, 1000], // 35 dB over the floor, but still quieter than -55
    ]);
    expect(events).toEqual([]);
  });

  it("treats digital silence and NaN frames as silence", () => {
    const { events } = run([
      [-Infinity, 500],
      [Number.NaN, 500],
    ]);
    expect(events).toEqual([]);
  });

  describe("barge-in", () => {
    it("reports bargeIn (not speechStart) when the user talks over the assistant", () => {
      const det = createTurnDetector();
      run([[ROOM, 1000]], {}, det);
      det.setMode("assistantSpeaking");
      const { events } = run([[-20, 400]], {}, det, 1000);
      expect(types(events)).toEqual(["bargeIn"]);
      expect(events[0].t).toBe(1000);
    });

    it("needs bargeInMinMs, so a word that would start a normal turn does not interrupt", () => {
      const det = createTurnDetector();
      run([[ROOM, 1000]], {}, det);
      det.setMode("assistantSpeaking");
      expect(run([[-20, 200]], {}, det, 1000).events).toEqual([]);
    });

    it("needs bargeInExtraDb on top of the start threshold (echo leaking through)", () => {
      const det = createTurnDetector();
      run([[ROOM, 1000]], {}, det);
      det.setMode("assistantSpeaking");
      // -45 is 15 dB over the floor: enough to start a turn, not to interrupt (needs 18).
      expect(run([[-45, 1000]], {}, det, 1000).events).toEqual([]);
    });

    it("after a barge-in the turn ends normally", () => {
      const det = createTurnDetector();
      run([[ROOM, 1000]], {}, det);
      det.setMode("assistantSpeaking");
      const { events } = run(
        [
          [-20, 600],
          [ROOM, 1000],
        ],
        {},
        det,
        1000,
      );
      expect(types(events)).toEqual(["bargeIn", "speechEnd", "turnEnd"]);
    });

    it("switching to the assistant closes an open turn without a turnEnd", () => {
      const det = createTurnDetector();
      run(
        [
          [ROOM, 1000],
          [VOICE, 500],
        ],
        {},
        det,
      );
      expect(det.snapshot().inTurn).toBe(true);
      det.setMode("assistantSpeaking");
      expect(det.snapshot().inTurn).toBe(false);
      expect(run([[ROOM, 1500]], {}, det, 1500).events).toEqual([]);
    });
  });

  it("reset forgets the room", () => {
    const { det } = run([[-40, 2000]]);
    det.reset();
    expect(det.snapshot().floorDb).toBe(-100);
  });

  it("rejects configs that break the model", () => {
    expect(() => createTurnDetector({ stopMarginDb: 15, startMarginDb: 10 })).toThrow(/hysteresis/);
    expect(() => createTurnDetector({ hangoverMs: 900, endOfTurnMs: 700 })).toThrow(/hangover/);
    expect(() => createTurnDetector({ frameMs: 0 })).toThrow(/frameMs/);
    expect(() => createTurnDetector({ bargeInMinMs: -1 })).toThrow(/bargeInMinMs/);
  });
});

describe("rmsDb", () => {
  it("full-scale sine is about -3 dBFS", () => {
    const s = Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
    expect(rmsDb(s)).toBeCloseTo(-3.01, 1);
  });
  it("halving amplitude is -6 dB", () => {
    const s = Array.from({ length: 4800 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000));
    expect(rmsDb(s)).toBeCloseTo(-9.03, 1);
  });
  it("silence and empty blocks floor at -100", () => {
    expect(rmsDb(new Float32Array(960))).toBe(-100);
    expect(rmsDb([])).toBe(-100);
  });
});
