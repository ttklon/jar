import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** D-060, шаг 169: текст внутри ZIP не обещает отсутствие сети или подпись. */
describe("инструкция portable-сборки", () => {
  it("честно называет сетевые пути и пределы проверки хеша", () => {
    const readme = readFileSync(new URL("../../scripts/portable-readme.txt", import.meta.url), "utf8");
    const workflow = readFileSync(new URL("../../.github/workflows/app.yml", import.meta.url), "utf8");
    expect(workflow).toContain("cp scripts/portable-readme.txt dist/portable/");
    expect(readme).toContain("могут использовать службы Windows");
    expect(readme).toContain("обращаться к сети");
    expect(readme).toContain("не удостоверяет издателя");
    expect(readme).toContain("Authenticode");
    expect(readme).not.toContain("ничего никуда не отправляется");
    expect(readme).not.toContain("ни сети");
  });
});
