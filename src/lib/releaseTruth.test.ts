import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("описание текущей Windows-сборки", () => {
  /** D-059, шаг 168: опубликованный старый MSI не доказывает, что он собирается сейчас. */
  it("отличает текущие артефакты CI от опубликованного релиза", () => {
    const config = JSON.parse(text("src-tauri/tauri.conf.json")) as { bundle: { targets: string[] } };
    const workflow = text(".github/workflows/app.yml");
    const readme = text("README.md");
    const audit = text("docs/READINESS-AUDIT.md");
    expect(config.bundle.targets).toEqual(["nsis"]);
    expect(workflow).toContain("name: Build configured NSIS installer");
    expect(workflow).not.toContain("name: Build installers (NSIS + MSI)");
    expect(readme).toContain("MSI в текущем конфиге не собирается");
    expect(readme).toContain("не обязательно соответствуют последнему коммиту ветки");
    expect(audit).toContain("MSI в текущем конфиге не собирается");
    expect(audit).toContain("опубликованный Release может отставать от ветки");
    expect(audit).not.toContain("Windows CI собирает NSIS, MSI");
  });
});
