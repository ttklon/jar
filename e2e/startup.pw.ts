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

test("политика страницы разрешает IPC Windows, но не произвольные сетевые адреса", async ({ page }) => {
  await page.route("http://ipc.localhost/probe", (route) => route.fulfill({ status: 200, body: "ok", headers: { "access-control-allow-origin": "*" } }));
  await page.route("http://example.invalid/probe", (route) => route.fulfill({ status: 200, body: "unexpected", headers: { "access-control-allow-origin": "*" } }));
  await page.goto("http://tauri.localhost:5173/");
  const result = await page.evaluate(async () => {
    const probe = async (url: string) => { try { return await (await fetch(url)).text(); } catch { return "blocked"; } };
    return { ipc: await probe("http://ipc.localhost/probe"), other: await probe("http://example.invalid/probe") };
  });
  expect(result).toEqual({ ipc: "ok", other: "blocked" });
});

test("старая meta-политика действительно блокировала IPC", async ({ page }) => {
  await page.route("http://tauri.localhost:5173/", async (route) => {
    const response = await route.fetch({ url: "http://127.0.0.1:5173/" });
    const html = (await response.text()).replace("; connect-src 'self' ipc: http://ipc.localhost", "");
    await route.fulfill({ response, body: html });
  });
  await page.route("http://ipc.localhost/probe", (route) => route.fulfill({ status: 200, body: "ok", headers: { "access-control-allow-origin": "*" } }));
  await page.goto("http://tauri.localhost:5173/");
  const result = await page.evaluate(async () => {
    try { return await (await fetch("http://ipc.localhost/probe")).text(); } catch { return "blocked"; }
  });
  expect(result).toBe("blocked");
});
