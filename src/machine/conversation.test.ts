import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor } from "xstate";
import { conversationMachine, THINKING_MS } from "./conversation";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function started() {
  const a = createActor(conversationMachine).start();
  a.send({ type: "START" });
  a.send({ type: "MIC_GRANTED" });
  return a;
}
const value = (a: ReturnType<typeof started>) => a.getSnapshot().value;

describe("conversation machine", () => {
  it("runs a full exchange: listen → user → thinking → assistant → listen", () => {
    const a = started();
    expect(value(a)).toBe("listening");
    a.send({ type: "SPEECH_START", t: 100 });
    expect(value(a)).toEqual({ userSpeaking: "talking" });
    a.send({ type: "SPEECH_END", t: 900 });
    expect(value(a)).toEqual({ userSpeaking: "paused" });
    a.send({ type: "TURN_END", t: 1600 });
    expect(value(a)).toBe("thinking");
    vi.advanceTimersByTime(THINKING_MS);
    expect(value(a)).toBe("assistantSpeaking");
    a.send({ type: "REPLY_DONE" });
    expect(value(a)).toBe("listening");
    const ctx = a.getSnapshot().context;
    expect(ctx.turns).toEqual([{ id: 1, startedAt: 100, endedAt: 1600, pauses: 1, bargeIn: false }]);
    expect(ctx.replies).toBe(1);
  });

  it("barge-in opens a new turn and counts the interruption", () => {
    const a = started();
    a.send({ type: "SPEECH_START", t: 0 });
    a.send({ type: "TURN_END", t: 1000 });
    vi.advanceTimersByTime(THINKING_MS);
    a.send({ type: "BARGE_IN", t: 2000 });
    expect(value(a)).toEqual({ userSpeaking: "talking" });
    const ctx = a.getSnapshot().context;
    expect(ctx.interruptions).toBe(1);
    expect(ctx.turns[1]).toMatchObject({ id: 2, startedAt: 2000, bargeIn: true });
    // A late REPLY_DONE from the cut reply must not end the user's turn.
    a.send({ type: "REPLY_DONE" });
    expect(value(a)).toEqual({ userSpeaking: "talking" });
  });

  it("talking again while thinking cancels the reply and reopens the same turn", () => {
    const a = started();
    a.send({ type: "SPEECH_START", t: 0 });
    a.send({ type: "TURN_END", t: 1000 });
    vi.advanceTimersByTime(THINKING_MS - 100);
    a.send({ type: "SPEECH_START", t: 1500 });
    vi.advanceTimersByTime(1000);
    expect(value(a)).toEqual({ userSpeaking: "talking" });
    const ctx = a.getSnapshot().context;
    expect(ctx.turns).toHaveLength(1);
    expect(ctx.turns[0].endedAt).toBeUndefined();
    expect(ctx.replies).toBe(0);
  });

  it("ignores BARGE_IN unless the assistant is talking", () => {
    const a = started();
    a.send({ type: "BARGE_IN", t: 5 });
    expect(value(a)).toBe("listening");
    expect(a.getSnapshot().context.interruptions).toBe(0);
  });

  it("denied mic keeps the reason and can retry", () => {
    const a = createActor(conversationMachine).start();
    a.send({ type: "START" });
    a.send({ type: "MIC_DENIED", reason: "blocked" });
    expect(value(a)).toBe("denied");
    expect(a.getSnapshot().context.error).toBe("blocked");
    a.send({ type: "RETRY" });
    expect(value(a)).toBe("requestingMic");
    expect(a.getSnapshot().context.error).toBeUndefined();
  });

  it("losing the device from any live state goes to micLost", () => {
    const a = started();
    a.send({ type: "SPEECH_START", t: 0 });
    a.send({ type: "DEVICE_LOST" });
    expect(value(a)).toBe("micLost");
    expect(a.getSnapshot().context.error).toMatch(/disconnected/);
  });

  it("STOP from the middle of a reply goes idle and the reply timer does not fire later", () => {
    const a = started();
    a.send({ type: "SPEECH_START", t: 0 });
    a.send({ type: "TURN_END", t: 1000 });
    a.send({ type: "STOP" });
    vi.advanceTimersByTime(THINKING_MS * 2);
    expect(value(a)).toBe("idle");
    expect(a.getSnapshot().context.replies).toBe(0);
  });
});
