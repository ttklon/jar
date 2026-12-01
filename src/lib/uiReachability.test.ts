import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(process.cwd(), "scripts/ui-reachability.mjs");
const roots: string[] = [];
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "jar-wiring-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("статический граф импортов", () => {
  /** D-057, шаг 165: типы, тесты и отдельные библиотеки не делают код доступным из приложения. */
  it("учитывает только транзитивные runtime импорты, включая ленивые и реэкспорт", () => {
    const root = fixture({
      "src/main.tsx": `import "./screens/app"; import type { T } from "./lib/types";`,
      "src/screens/app.tsx": `import "../lib/visible"; import("../lib/lazy"); export { value } from "../lib/exported"; export type { E } from "../lib/types2";`,
      "src/lib/visible.ts": `import "./nested"; import { type T } from "./types"; // import "./commented"`,
      "src/lib/nested.ts": `import "./visible";`,
      "src/lib/lazy.ts": `export const x = 1;`,
      "src/lib/exported.ts": `export const value = 1;`,
      "src/lib/types.ts": `export type T = string;`,
      "src/lib/types2.ts": `export type E = string;`,
      "src/lib/orphan.ts": `import "./isolated";`,
      "src/lib/isolated.ts": `export const x = 1;`,
      "src/lib/commented.ts": `export const x = 1;`,
      "src/lib/not-counted.test.ts": `import "./orphan";`,
    });
    const got = JSON.parse(execFileSync("node", [script, "--root", root, "--json"], { encoding: "utf8" }));
    expect([got.libraryModules, got.reachable, got.unreachable]).toEqual([9, 4, 5]);
    expect(got.unconnected).toEqual(["lib/commented.ts", "lib/isolated.ts", "lib/orphan.ts", "lib/types.ts", "lib/types2.ts"]);
  });

  it("не выдаёт неполный граф за результат при отсутствующем локальном импорте", () => {
    const root = fixture({ "src/main.tsx": `import "./missing";` });
    const result = spawnSync("node", [script, "--root", root, "--json"], { encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("unresolved local imports");
    expect(result.stdout).toBe("");
  });
});
