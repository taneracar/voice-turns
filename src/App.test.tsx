import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import { MicError, type MicCallbacks, type OpenMic } from "./audio/mic";

/**
 * A fake microphone: the test pushes dB frames by hand and controls when the
 * stand-in reply finishes. Real audio is covered by the Playwright suite.
 */
function fakeMic() {
  let cb: MicCallbacks | null = null;
  let t = 0;
  let finishReply: (() => void) | null = null;
  const cuts: number[] = [];
  let stops = 0;
  const open: OpenMic = async (callbacks) => {
    cb = callbacks;
    return {
      deviceLabel: "Fake mic",
      now: () => t,
      playReply: () => {
        let resolve!: () => void;
        const done = new Promise<void>((r) => (resolve = r));
        finishReply = resolve;
        return {
          done,
          cut: () => {
            cuts.push(t);
            return t + 30;
          },
        };
      },
      stop: () => {
        stops++;
      },
    };
  };
  return {
    open,
    cuts,
    stops: () => stops,
    feed(db: number, ms: number) {
      act(() => {
        for (let i = 0; i < ms / 20; i++) {
          cb!.onFrame({ db, t });
          t += 20;
        }
      });
    },
    async finishReply() {
      await act(async () => finishReply?.());
    },
    unplug() {
      act(() => cb!.onEnded());
    },
  };
}

const state = () => screen.getByTestId("state").dataset.state;
const kinds = () => Array.from(document.querySelectorAll("[data-kind]")).map((e) => (e as HTMLElement).dataset.kind);

async function wait(ms: number) {
  await act(() => new Promise((r) => setTimeout(r, ms)));
}

describe("App with a fake mic", () => {
  it("full exchange, then a barge-in that cuts the reply and is counted", async () => {
    const mic = fakeMic();
    render(<App openMic={mic.open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    expect(state()).toBe("listening");
    expect(screen.getByText("Input: Fake mic")).toBeInTheDocument();

    mic.feed(-60, 1000);
    mic.feed(-25, 800);
    expect(state()).toBe("userSpeaking");
    expect(screen.getByRole("status")).toHaveTextContent("You're talking");
    mic.feed(-60, 300);
    expect(screen.getByRole("status")).toHaveTextContent("You paused");
    mic.feed(-60, 600);
    expect(state()).toBe("thinking");

    await wait(700);
    expect(state()).toBe("assistantSpeaking");
    expect(screen.getByTestId("replies")).toHaveTextContent("1");

    // Echo-level sound does not interrupt; a real talk-over does.
    mic.feed(-45, 600);
    expect(state()).toBe("assistantSpeaking");
    mic.feed(-20, 400);
    expect(state()).toBe("userSpeaking");
    expect(mic.cuts).toHaveLength(1);
    expect(screen.getByTestId("interruptions")).toHaveTextContent("1");
    expect(screen.getByTestId("cutoff").textContent).toMatch(/^\d+ ms$/);
    expect(kinds()).toEqual(["speechStart", "speechEnd", "turnEnd", "replyStart", "bargeIn", "replyCut"]);

    // The cut reply resolving later must not end the user's new turn.
    await mic.finishReply();
    expect(state()).toBe("userSpeaking");
  });

  it("a reply that plays to the end returns to listening", async () => {
    const mic = fakeMic();
    render(<App openMic={mic.open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    mic.feed(-60, 1000);
    mic.feed(-25, 600);
    mic.feed(-60, 800);
    await wait(700);
    expect(state()).toBe("assistantSpeaking");
    await mic.finishReply();
    expect(state()).toBe("listening");
    expect(kinds().at(-1)).toBe("replyEnd");
  });

  it("shows why the mic was blocked and offers a retry", async () => {
    const open: OpenMic = async () => {
      throw new MicError("Microphone access was blocked.", "denied");
    };
    render(<App openMic={open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    expect(state()).toBe("denied");
    expect(screen.getByRole("alert")).toHaveTextContent("Microphone access was blocked.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("unplugging the mic stops the session and says so", async () => {
    const mic = fakeMic();
    render(<App openMic={mic.open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    mic.unplug();
    expect(state()).toBe("micLost");
    expect(screen.getByRole("alert")).toHaveTextContent(/disconnected/);
    expect(mic.stops()).toBe(1);
  });

  it("turning the mic off releases it", async () => {
    const mic = fakeMic();
    render(<App openMic={mic.open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    await userEvent.click(screen.getByRole("button", { name: "Turn mic off" }));
    expect(state()).toBe("idle");
    expect(mic.stops()).toBe(1);
  });

  it("turning the mic off while the permission prompt is open releases the late stream", async () => {
    let grant!: () => void;
    let stopped = 0;
    const open: OpenMic = () =>
      new Promise((resolve) => {
        grant = () =>
          resolve({ deviceLabel: "Late mic", now: () => 0, playReply: () => ({ done: new Promise(() => {}), cut: () => 0 }), stop: () => stopped++ });
      });
    render(<App openMic={open} />);
    await userEvent.click(screen.getByRole("button", { name: "Turn mic on" }));
    expect(state()).toBe("requestingMic");
    await userEvent.click(screen.getByRole("button", { name: "Turn mic off" }));
    await act(async () => grant());
    expect(state()).toBe("idle");
    expect(stopped).toBe(1);
  });
});
