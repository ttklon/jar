import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { voice, welcome } from "../i18n/ru";

const workflow = readFileSync(new URL("../../.github/workflows/app.yml", import.meta.url), "utf8");
const script = readFileSync(new URL("../../scripts/test-portable-window.ps1", import.meta.url), "utf8");
const installedScript = readFileSync(new URL("../../scripts/test-installed-window.ps1", import.meta.url), "utf8");
const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const config = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");

// Шаг 182: проверка конструкции теста; настоящая проверка только в Windows job.
describe("portable UI Automation в Windows CI", () => {
  it("meta CSP не блокирует IPC, разрешённый политикой приложения", () => {
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
    expect(csp).toBe(config.app.security.csp);
    expect(csp).toContain("connect-src 'self' ipc: http://ipc.localhost");
    expect(csp).not.toMatch(/connect-src[^;]*\*/);
  });
  it("проверяет окно и IPC установленной программы, а не только режим самопроверки", () => {
    expect(installedScript).toContain("Start-Process -FilePath $setup");
    expect(installedScript).toContain("Installed executable differs from build");
    expect(installedScript).toContain("MatchesNsis");
    expect(installedScript).toContain("__TAURI_BUNDLE_TYPE_VAR_UNK");
    expect(installedScript).toContain("__TAURI_BUNDLE_TYPE_VAR_NSS");
    expect(installedScript).toContain("NSIS binary comparison self-test failed");
    expect(installedScript).toContain("$psi.Environment['LOCALAPPDATA'] = $local");
    expect(installedScript).toContain("$clicked = $true");
    expect(installedScript).toContain("$ready = $true");
    expect(installedScript).toContain("UI and registry IPC");
    expect(installedScript).toContain("not automatically validated");
  });
  it("проверяет настоящий ZIP и найденный в нём exe, а не подставной UI", () => {
    expect(script).toContain("Expand-Archive -LiteralPath 'dist/zshelper-portable.zip'");
    expect(script).toContain("Get-FileHash -Algorithm SHA256");
    expect(script).toContain("src-tauri/target/release/zshelper.exe");
    expect(script).toContain("[Diagnostics.Process]::Start($psi)");
    expect(script).toContain("$psi.Environment['APPDATA'] = $appdata");
    expect(script).toContain("$psi.Environment['LOCALAPPDATA'] = $localdata");
    expect(script).toContain("IsWindowVisible");
    expect(script).toContain("[System.Windows.Automation.AutomationElement]::FromHandle");
    expect(script).toContain("$proc.HasExited");
    expect(script).toContain("$proc.Kill($true)");
  });
  it("ищет реальную подпись главного поля, а не только процесс или рамку окна", () => {
    const matches = [...script.matchAll(/FromBase64String\('([^']+)'\)/g)];
    expect(matches.map((match) => Buffer.from(match[1]!, "base64").toString("utf8"))).toEqual([voice.heard, welcome.start, config.app.windows.find((window: { label: string }) => window.label === "widget").title]);
    expect(app).toContain("<Welcome");
    expect(script).toContain("$pattern.Invoke()");
    expect(script).toContain("$welcomeStarted -and (VisibleEntry)");
    expect(script).toContain("$clock.Elapsed.TotalSeconds -lt 20");
    expect(script).toContain("$until = $clock.Elapsed.TotalSeconds + 30");
    expect(script).toContain("if (-not (VisibleEntry)) { throw");
    expect(script).toContain("not human observation");
    expect(script).toContain("visual content not validated");
    expect(script).toContain("$graphics.CopyFromScreen");
    expect(workflow).toContain("portable-window.png");
  });
  it("сохраняет отчёт об ошибке и блокирует релиз при провале", () => {
    const bundle = workflow.slice(workflow.indexOf("\n  bundle:"), workflow.indexOf("\n  rust:"));
    expect(bundle).toContain("runs-on: windows-latest");
    expect(bundle).toContain("run: ./scripts/test-portable-window.ps1");
    expect(bundle).toContain("id: portable_ui");
    expect(bundle).toContain("steps.portable_ui.outcome != 'success'");
    expect(bundle).toContain("name: portable-window-evidence");
    expect(bundle).toContain("run: ./scripts/test-installed-window.ps1 -Installer artifacts/reported-installer/ZShelper_0.1.0_x64-setup.exe -Label released");
    expect(bundle).toContain("-Label candidate");
    expect(bundle).toContain("steps.installed_ui.outcome != 'success'");
    expect(bundle).toContain("name: installed-window-evidence");
    const publish = workflow.slice(workflow.indexOf("\n  publish-preview:"));
    expect(publish).toContain("needs: [web, rust, voice-simulation, bundle, sbom, report]");
    expect(publish).toContain("contains(github.event.head_commit.message, '[publish-preview]')");
    expect(publish).toContain('if [ "$GITHUB_EVENT_NAME" = "push" ]; then RELEASE_TAG="$preview"; fi');
    expect(publish).toContain("actions/download-artifact@v4");
    expect(publish.indexOf("--verify release-files/zshelper-release.json")).toBeLessThan(publish.indexOf("- name: Publish GitHub pre-release"));
    expect(publish).toContain('m.commit !== process.env.GITHUB_SHA');
    expect(publish).toContain('--prerelease');
    expect(publish).toContain('${expected}-preview.${GITHUB_SHA:0:12}');
  });
});
