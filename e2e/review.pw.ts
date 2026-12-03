import { expect, test } from "@playwright/test";

declare global {
  interface Window { reviewSimulation: { commands: string[]; reviewed: boolean } }
}

// D-096: simulated IPC and records; no real database or action is touched.
test("explicit review marks only the stopped record and never runs a plan", async ({ page }) => {
  await page.goto("/e2e/review.html");
  await page.getByLabel("Цель плана для проверки").fill("тестовая цель");
  await page.getByRole("button", { name: "Найти записи" }).click();
  await expect(page.getByText("Запуск 5: тестовая цель")).toBeVisible();
  await expect(page.getByText(/он может ещё работать/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Рассмотреть запись 6" })).toHaveCount(0);
  await page.getByRole("button", { name: "Рассмотреть запись 5" }).click();
  const confirm = page.getByRole("button", { name: "Разрешить новый запуск для этой записи" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox", { name: /Я проверил изменения/ }).check();
  await confirm.click();
  await expect(page.getByText(/Решение записано для этой записи/)).toBeVisible();
  await expect(page.getByText("Запуск 6: тестовая цель")).toBeVisible();
  const state = await page.evaluate(() => window.reviewSimulation);
  expect(state.reviewed).toBe(true);
  expect(state.commands).toEqual(["plans_needing_review", "acknowledge_stopped_plan", "plans_needing_review"]);
});

// D-098: fixture-only overview, no database or external action.
test("overview finds a blocking record without knowing its goal", async ({ page }) => {
  await page.goto("/e2e/review.html");
  await page.getByRole("button", { name: "Показать блокирующие записи по всем целям" }).click();
  await expect(page.getByText("Запуск 6: тестовая цель")).toBeVisible();
  await expect(page.getByText(/он может ещё работать/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Следующая страница" })).toBeDisabled();
  expect((await page.evaluate(() => window.reviewSimulation)).commands).toEqual(["all_plans_needing_review"]);
});
