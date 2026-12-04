import { test, expect } from "@playwright/test";

// D-102: UI and IPC are simulated; this does not replace a real database.
test("all memory views refuse online replacement", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient"));
  await page.goto("/e2e/memory-safety.html");
  await expect(page.getByText("симуляция: база недоступна")).toBeVisible();
  await expect(page.getByText("симуляция: снимок при запуске не создан")).toBeVisible();
  await expect(page.getByText(/самая поздняя распознанная дата/)).toBeVisible();
  await page.getByRole("button", { name: "Прогнать проверки" }).click();
  await expect(page.getByText("симуляция: база повреждена")).toBeVisible();
  for (const name of ["Вернуть", "Восстановить память из последней копии", "Пересоздать базу памяти"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  const commands = await page.evaluate(() => (window as unknown as { memorySafetySimulation: { commands: string[] } }).memorySafetySimulation.commands);
  expect(commands).toContain("memory_backups");
  expect(commands).toContain("self_check");
  expect(commands).not.toContain("memory_restore");
  expect(commands).not.toContain("repair_memory");
  expect(commands).not.toContain("repair");
});

// D-109/D-110, шаг 198: IPC is mocked; no actual SQLite or filesystem access.
test("uncertain copy and inaccessible list are not presented as good or empty", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient"));
  await page.goto("/e2e/memory-safety.html?backup=sidecar");
  await expect(page.getByText("симуляция: рядом с копией остался SQLite-журнал")).toBeVisible();
  await expect(page.getByText(/проверенных копий не найдено/)).toBeVisible();
  await page.goto("/e2e/memory-safety.html?backup=error");
  await expect(page.getByText(/Не удалось прочитать список копий:.*папка копий недоступна/)).toBeVisible();
  await expect(page.getByText(/Копии не найдены/)).toHaveCount(0);
});
