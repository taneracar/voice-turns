import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("a blocked microphone shows the reason and a retry", async ({ page }) => {
  // Headless Chromium has no permission prompt to refuse (it answers NotSupportedError),
  // so this test stubs getUserMedia to reject the way a browser does when the user blocks it.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Turn mic on" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "denied");
  await expect(page.getByRole("alert")).toContainText("blocked");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});
