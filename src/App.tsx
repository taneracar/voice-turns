import { useCallback } from "react";
import { EventLog } from "./components/EventLog";
import { LevelMeter } from "./components/LevelMeter";
import { StatePill } from "./components/StatePill";
import { useVoiceTurns, type VoiceTurnsOptions } from "./useVoiceTurns";

const HINT: Partial<Record<string, string>> = {
  idle: "Turn the mic on and say a sentence. When you stop for about 0.7 s, your turn ends and a stand-in assistant voice answers. Talk over it to interrupt.",
  requestingMic: "Your browser is asking for microphone access.",
  listening: "Say something. Short noises (a click, a cough) shouldn't start a turn.",
  userSpeaking: "Short pauses keep the turn open. Stop for about 0.7 s to end it.",
  thinking: "If you keep talking now, the reply is dropped and your turn continues.",
  assistantSpeaking: "Talk over it to cut it off. Its own voice shouldn't trigger that; headphones help if it does.",
};

export function App(props: VoiceTurnsOptions) {
  const v = useVoiceTurns(props);
  const frames = useCallback(() => v.history.current, [v.history]);
  const on = !["idle", "denied", "micLost"].includes(v.state);
  const lastBargeIn = v.bargeInMs.at(-1);
  const level = v.snapshot;

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Voice turns</h1>
        <p className="max-w-prose text-sm text-muted">
          Turn-taking for a voice assistant, from your real microphone: when you start, pause, finish, and interrupt. Everything
          runs in this tab; no audio leaves your device.
        </p>
      </header>

      <section className="card flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="mic-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="mic-heading" className="sr-only">
            Microphone
          </h2>
          <StatePill state={v.state} paused={v.paused} />
          {on ? (
            <button type="button" className="btn-ghost" onClick={v.stop}>
              Turn mic off
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={() => void v.start()}>
              {v.state === "idle" ? "Turn mic on" : "Try again"}
            </button>
          )}
        </div>

        {v.context.error && (v.state === "denied" || v.state === "micLost") ? (
          <p role="alert" className="rounded-xl border border-danger/40 px-3 py-2 text-sm text-danger">
            {v.context.error}
          </p>
        ) : (
          <p className="text-sm text-muted">{HINT[v.state]}</p>
        )}

        <LevelMeter
          frames={frames}
          label={
            on
              ? `Microphone level trace. Noise floor ${Math.round(level.floorDb)} dB, speech starts above ${Math.round(level.startThresholdDb)} dB.`
              : "Microphone level trace, mic off."
          }
        />
        {v.deviceLabel && on && <p className="truncate text-xs text-muted">Input: {v.deviceLabel}</p>}
      </section>

      <div className="grid gap-5 sm:grid-cols-[1fr_1.4fr]">
        <section className="card p-4 sm:p-5" aria-labelledby="stats-heading">
          <h2 id="stats-heading" className="mb-3 text-sm font-semibold">
            This session
          </h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Stat label="Your turns" value={v.context.turns.length} testId="turns" />
            <Stat label="Replies" value={v.context.replies} testId="replies" />
            <Stat label="Interruptions" value={v.context.interruptions} testId="interruptions" />
            <Stat
              label="Last cut-off"
              value={lastBargeIn === undefined ? "–" : `${lastBargeIn} ms`}
              testId="cutoff"
              hint="From your first word over the reply to the reply going silent."
            />
          </dl>
        </section>

        <section className="card p-4 sm:p-5" aria-labelledby="log-heading">
          <h2 id="log-heading" className="mb-3 text-sm font-semibold">
            Events
          </h2>
          <div className="max-h-72 overflow-y-auto" tabIndex={0} aria-label="Event list, scrollable">
            <EventLog entries={v.log} />
          </div>
        </section>
      </div>

      <footer className="mt-auto text-xs text-muted">
        The assistant voice is a synthesized stand-in, not a model or TTS. Turn detection is energy-based; see the README for its
        limits.
      </footer>
    </div>
  );
}

function Stat({ label, value, testId, hint }: { label: string; value: string | number; testId: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-ink/[0.04] p-3">
      <dt className="text-xs text-muted" title={hint}>
        {label}
      </dt>
      <dd data-testid={testId} className="mt-1 font-mono text-lg tabular-nums">
        {value}
      </dd>
    </div>
  );
}
