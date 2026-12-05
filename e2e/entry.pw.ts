import { test, expect, type Page } from "@playwright/test";

// Browser simulation with mocked IPC: not Windows desktop acceptance.
async function warmup(page: Page) {
  await page.goto("/e2e/entry.html");
  await page.waitForLoadState("networkidle");
}

async function loaded(page: Page) {
  await warmup(page);
  await page.goto("/e2e/entry.html");
  await expect(page.getByRole("textbox", { name: "Услышал" })).toBeVisible({ timeout: 20_000 });
}

test("основное поле доступно с клавиатуры и Enter отправляет задачу", async ({ page }) => {
  await loaded(page);
  const field = page.getByRole("textbox", { name: "Услышал" });
  await expect(page.getByRole("textbox", { name: /скажи или напиши/ })).toBeHidden();
  let reached = false;
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab");
    if (await field.evaluate((el) => document.activeElement === el)) { reached = true; break; }
  }
  expect(reached).toBe(true);
  await page.keyboard.type("сколько места на диске");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("сколько места на диске");
  // Тестовый IPC фиксирует именно переданную фразу, а не только содержимое поля.
  await expect(page.locator("html")).toHaveAttribute("data-last-plan-query", "сколько места на диске");
  await expect(page.getByText(/не нашлось ни одного/i)).toHaveCount(0);
});

test("навигация отдельно от ввода; с другого экрана фраза возвращается в разговор", async ({ page }) => {
  await loaded(page);
  await page.getByText("Все разделы", { exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "История", exact: true }).click();
  await expect(page.getByRole("heading", { name: "История", level: 1 })).toBeVisible();
  const entry = page.getByRole("textbox", { name: /скажи или напиши/ });
  await entry.fill("создай папку");
  await entry.press("Enter");
  await expect(page.getByRole("textbox", { name: "Услышал" })).toHaveValue("создай папку");
  await expect(entry).toBeHidden();
});

test("на узком экране поле и навигация доступны без горизонтального переполнения", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await loaded(page);
  await expect(page.getByRole("navigation").getByRole("button", { name: "Голос", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const box = await page.getByRole("textbox", { name: "Услышал" }).boundingBox();
  expect(box?.y).toBeLessThan(400);
  for (const button of await page.getByRole("button", { name: /^подставить:/ }).all()) {
    const bounds = await button.boundingBox();
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(640);
  }
});

test("ограничение не запускает поиск и исправленный запрос принимается", async ({ page }) => {
  await loaded(page);
  const field = page.getByRole("textbox", { name: "Услышал" });
  await field.fill("проверь место завтра");
  await field.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Запрос не запланирован" })).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-last-plan-query");
  await field.fill("сколько места на диске");
  await field.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-last-plan-query", "сколько места на диске");
});

// D-112, шаг 199: тест полного интерфейса с искусственным отказом IPC, не реальной базой.
test("предупреждение о временной памяти остаётся при переходе на другой экран", async ({ page }) => {
  await warmup(page);
  await page.goto("/e2e/entry.html?memoryFailure=1");
  const warning = page.getByText("Тест: основная база недоступна, данные временной базы не сохраняются");
  await expect(warning).toBeVisible();
  await page.getByText("Все разделы", { exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "История", exact: true }).click();
  await expect(warning).toBeVisible();
  await page.getByRole("navigation").getByRole("button", { name: "Настройки", exact: true }).click();
  await expect(warning).toBeVisible();
  await expect(warning).toHaveCount(1);
});


test("ответ ядра виден без раскрытия деталей; переход к откату ничего не запускает", async ({ page }) => {
  await loaded(page);
  const field = page.getByRole("textbox", { name: "Услышал" });
  await field.fill("покажи тестовый отчёт");
  await field.press("Enter");
  await expect(page.getByText(/Ограничение по выбранным папкам не применяется/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Выполнить", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Согласиться на план целиком" })).toHaveCount(0);
  await page.getByLabel("разрешить шаг 1").check();
  await page.getByRole("button", { name: "Выполнить", exact: true }).click();
  await expect(page.getByText(/Шаг 1: test\|проверить\|место.*свободно 12 ГБ/)).toBeVisible();
  await expect(page.getByText("Это ответ ядра; достижение цели отдельно не проверено.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Вернуть сделанное" })).toHaveCount(0);
  await page.getByRole("button", { name: "Открыть журнал отката за сессию" }).click();
  await expect(page.getByRole("heading", { name: "Настройки", level: 1 })).toBeVisible();
  await expect(page.getByText(/всей текущей сессии, не отдельной задачи/)).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-undo-called");
});
