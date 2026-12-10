import { expect, test } from "@playwright/test";
import { fakeMicLaunch } from "./fakeMic";

// Room tone with three 30 ms clicks (synthetic): none of them is a turn.
test.use({ launchOptions: fakeMicLaunch("clicks"), permissions: ["microphone"] });

test("short clicks never start a turn", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Turn mic on" }).click();
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "listening");
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId("state")).toHaveAttribute("data-state", "listening");
  await expect(page.getByTestId("turns")).toHaveText("0");
  await expect(page.locator("[data-kind]")).toHaveCount(0);
});
