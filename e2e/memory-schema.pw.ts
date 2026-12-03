import { test, expect } from "@playwright/test";

// D-101: simulated IPC only, not SQLite, an upgrade, or a real restore.
test("newer schema warning offers no automatic repair", async ({ page }) => {
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient"));
  await page.goto("/e2e/memory-schema.html");
  await expect(page.getByText(/схема памяти 4 новее поддерживаемой 3/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Восстановить память из последней копии" })).toHaveCount(0);
  const commands = await page.evaluate(() => (window as unknown as { schemaSimulation: { commands: string[] } }).schemaSimulation.commands);
  expect(commands).toEqual(["app_status"]);
});
