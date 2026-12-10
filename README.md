# voice-turns

Turn-taking for a voice assistant, from a real microphone, in the browser. It decides when the user **starts talking**, **pauses**, **finishes their turn**, and **talks over the assistant** (barge-in), and it cuts the assistant's audio when they do.

**Live demo:** https://voice-turns.vercel.app (Chrome or Edge recommended; it asks for the microphone, and no audio leaves the tab).

It is the audio half that my earlier [talkback](https://github.com/taneracar/talkback) demo simulated: talkback used a scripted transcript and a fake level meter, and this one runs on real `getUserMedia` audio.

```
mic ─▶ getUserMedia (echo cancellation on)
     ─▶ AudioWorklet: 20 ms frames → RMS dBFS        (audio thread)
     ─▶ turn detector: floor, thresholds, timers       (pure TS, unit tested)
     ─▶ XState machine: who has the floor              (listening / user / thinking / assistant)
     ─▶ reply player: stand-in voice, cut on barge-in   (Web Audio)
```

**Stack:** React 19, TypeScript, Vite, Tailwind 4, XState 5, Web Audio (AudioWorklet), Storybook 11, Vitest, Playwright + axe.

## Run it

```bash
npm install
npm run dev          # http://localhost:5211, click "Turn mic on"
npm test             # unit + component tests
npm run e2e          # real Chromium, fake mic from a WAV file
npm run storybook    # component states
```

Headphones help: without them, it all depends on how well your browser cancels the echo of the stand-in voice.

## Design decisions

- **Measure on the audio thread, decide on the main thread.** The AudioWorklet only cuts audio into 20 ms frames and posts one number per frame. All the turn logic is a pure function (`createTurnDetector`) that takes `(dB, time)`. So the logic can be tested with exact frame sequences, and the same code runs on live audio.
- **Adaptive noise floor.** The floor falls quickly toward quieter frames and rises slowly (1.5 dB/s). A fan switching on gets absorbed within seconds, but it can't creep up during speech because the floor is frozen while the user talks. An absolute minimum (-55 dBFS) stops a silent room from treating a breath as speech.
- **Hysteresis.** Speech has to go 12 dB over the floor to start, but only 6 dB over to keep going, so a soft syllable doesn't split a sentence.
- **Pause and end of turn are separate timers.** After 200 ms of quiet it's a pause; after 700 ms the turn ends. Talking again inside that window continues the same turn. The onset is backdated to the first loud frame, so the timeline shows when the user actually started, not when the detector became sure.
- **Barge-in needs more evidence.** While the assistant is talking, the mic also hears the assistant: echo cancellation reduces that but never removes it fully. So interrupting needs 6 dB more and 250 ms instead of 120 ms. That trades about 130 ms of extra latency for fewer false interruptions. The cost is shown in the UI: "Last cut-off" is the time from the user's first loud frame to the reply going silent, measured on the AudioContext clock.
- **The machine owns the conversation; audio doesn't.** XState decides who has the floor. If the user starts talking during "thinking", the reply is dropped and the same turn continues. A late `REPLY_DONE` from a reply that was already cut is ignored. Unplugging the mic, a denied permission, and pressing stop while the permission prompt is still open are all explicit states or handled races.
- **Renders at human speed.** 50 frames a second go into a ref, and a canvas draws them on `requestAnimationFrame`. React only re-renders when the state, the events, or the floor actually change.
- **Swappable edges.** The mic and the reply player sit behind a small `OpenMic` / `MicSession` interface. A LiveKit or WebRTC track could replace them without changing the detector or the machine. The component tests use a fake that pushes dB frames by hand.

## How it was tested

| Layer | What | Count |
|---|---|---|
| Detector (Vitest) | onset backdating, clicks ignored, pause vs end of turn, hysteresis, floor adapts up and down, floor frozen while speaking, absolute minimum, NaN/-∞ frames, barge-in needs extra level *and* duration, config validation, RMS → dBFS math | 22 |
| Machine (Vitest) | full exchange, barge-in counting, talking during "thinking" cancels the reply, stray events ignored, denied and lost mic, STOP cancels the pending reply timer | 7 |
| App (Vitest + Testing Library, fake mic) | full exchange; echo-level sound does not interrupt but a real talk-over does; a late reply end after a cut is ignored; denied mic; unplugged mic; mic off; stop during the permission prompt releases the late stream | 6 |
| Browser (Playwright, Chromium, desktop + Pixel 7) | **real audio path** with Chromium's fake capture device playing a WAV: exact event sequence for a turn with a pause, a reply, a talk-over and a second reply; cut-off time is within range; mic-off; clicks-only file never starts a turn; denied-permission screen; axe WCAG 2.1 AA; no sideways scroll on a phone | 10 |

I also broke the code on purpose to check that the tests catch it, then put it back: removing hysteresis, removing the extra barge-in level, letting the floor rise during speech, and stamping worklet frames in seconds instead of ms. Each one failed at least one test.

Locally, the Playwright run measured a cut-off of **290 to 299 ms** for a synthetic talk-over: the 250 ms barge-in window, plus the 30 ms fade, plus frame rounding. That figure comes from a generated WAV in headless Chromium. It is not a measurement with real people or real rooms.

## Honest limits

- **Energy-based, not a speech model.** A loud TV, music or a dog barking counts as speech. A real product would add a model-based VAD (for example Silero running in ONNX Runtime Web) and, for the end of a turn, a semantic endpointer that knows "I want to book a…" isn't finished.
- **The assistant voice is a synthesized stand-in** (a voiced tone with a syllable rhythm). There's no TTS, model or network. LiveKit/WebRTC isn't wired up; the interface where it would plug in is.
- **The test audio is synthetic.** The WAV fixtures are generated by `scripts/make-fixtures.ts` (harmonic tones and white noise), so the thresholds haven't been tuned on recorded speech, accents or noisy rooms.
- **Echo handling is the browser's.** Barge-in on laptop speakers depends on Chromium/Safari's echo cancellation. Only Chromium was tested; Safari and Firefox were not.
- **The denied-permission e2e test stubs `getUserMedia`**, because headless Chromium has no prompt to refuse (it answers `NotSupportedError`). Everything else in the browser suite uses the real API.
- Not tested with a screen reader. The state is a `role="status"` region and errors use `role="alert"`, but announcements were only checked through axe and the accessibility tree.
