import { expect, test } from "@playwright/test";

// Browser-only contract: native windows, tray, hotkeys and actual ASR are not exercised.
test("setup opens a separate panel rather than embedding the request field", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const start = page.getByRole("button", { name: "К разговору" });
  await expect(start).toBeVisible();
  const popup = page.waitForEvent("popup");
  await start.click();
  const panel = await popup;
  await expect(panel.getByRole("textbox", { name: "Услышал" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Услышал" })).toHaveCount(0);
});

test("panel keeps the entered request visible and fits a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 560 });
  await page.goto("/?widget=1");
  const field = page.getByRole("textbox", { name: "Услышал" });
  await field.fill("сколько места на диске");
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(page.getByRole("region", { name: "История диалога в этом окне" })).toContainText("сколько места на диске");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole("note")).toContainText("глобальные клавиши здесь недоступны");
});
