import { fileURLToPath } from "node:url";

/**
 * Chromium flags that replace the microphone with a WAV file (played once,
 * from when capture starts) and auto-accept the permission prompt.
 * The WAVs are synthetic; see scripts/make-fixtures.ts.
 */
export function fakeMicLaunch(fixture: string) {
  const file = fileURLToPath(new URL(`./fixtures/${fixture}.wav`, import.meta.url));
  return {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${file}%noloop`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  };
}
