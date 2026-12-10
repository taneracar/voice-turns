import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fakeMicLaunch } from "./fakeMic";

// Real Chromium audio path: getUserMedia → AudioWorklet → detector → XState → Web Audio reply.
// Only the microphone is fake: it plays e2e/fixtures/conversation.wav (synthetic).
test.use({ launchOptions: fakeMicLaunch("conversation"), permissions: ["microphone"] });

const kinds = (page: Page) => page.locator("[data-kind]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind));

test("a turn with a pause, a reply, a talk-over, and a reply that plays out", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Turn mic on" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "listening");
  await expect(page.getByText(/^Input: /)).toBeVisible();

  // The file is ~14 s long; the second reply ends around 10 s in.
  await expect(page.getByTestId("replies")).toHaveText("2", { timeout: 15_000 });
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "listening", { timeout: 6_000 });

  expect(await kinds(page)).toEqual([
    "speechStart",
    "speechEnd", // the 350 ms pause…
    "speechStart", // …does not end the turn
    "speechEnd",
    "turnEnd",
    "replyStart",
    "bargeIn",
    "replyCut",
    "speechEnd",
    "turnEnd",
    "replyStart",
    "replyEnd",
  ]);
  await expect(page.getByTestId("turns")).toHaveText("2");
  await expect(page.getByTestId("interruptions")).toHaveText("1");

  // From the talk-over onset to silence: at least the 250 ms barge-in window plus the 30 ms fade.
  const cutoff = Number((await page.getByTestId("cutoff").textContent())!.replace(" ms", ""));
  expect(cutoff).toBeGreaterThanOrEqual(280);
  expect(cutoff).toBeLessThan(600);
});

test("turning the mic off releases the track", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Turn mic on" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "listening");
  await page.getByRole("button", { name: "Turn mic off" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "idle");
  await expect(page.getByRole("button", { name: "Turn mic on" })).toBeVisible();
});

test("no axe violations and no sideways scroll, mic on", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Turn mic on" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "userSpeaking", { timeout: 5_000 });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
