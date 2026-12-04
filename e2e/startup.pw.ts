import { expect, test } from "@playwright/test";

// Browser checks for visible startup failure, not Windows/WebView2 GPU acceptance.
test("при недоступном модуле видна подсказка, а данные не стираются", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("startup-test", "keep"));
  await page.route("**/src/main.tsx", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Запускается ZShelper" })).toBeVisible();
  await expect(page.getByText(/интерфейс не загрузился/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("startup-test"))).toBe("keep");
});

test("при обычной загрузке заглушка заменяется реальным интерфейсом", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "К разговору" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Запускается ZShelper" })).toHaveCount(0);
});
