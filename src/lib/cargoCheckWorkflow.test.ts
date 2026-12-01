import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../../.github/workflows/app.yml", import.meta.url), "utf8");

describe("Windows cargo check в CI", () => {
  it("запускает явную проверку с lock-файлом и не пропускает ошибку", () => {
    const start = workflow.indexOf("\n  rust:");
    expect(start).toBeGreaterThan(-1);
    const rust = workflow.slice(start);
    expect(rust).toContain("runs-on: windows-latest");
    expect(rust).toContain("cargo check --locked --manifest-path src-tauri/Cargo.toml > cargo-check.log 2>&1");
    expect(rust).toContain('echo "status=$code" >> "$GITHUB_OUTPUT"');
    expect(rust).toContain("if: steps.cargo_check.outputs.status != '0'");
    expect(rust).toContain("python scripts/ci_annotate.py cargo-check.log");
    expect(rust.indexOf("- name: Cargo check gate")).toBeLessThan(rust.indexOf("- name: Clippy"));
    expect(rust.slice(rust.indexOf("- name: Cargo check gate"), rust.indexOf("- name: Clippy"))).toContain("exit 1");
  });
});
