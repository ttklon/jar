// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPlan } from "./index";
import { runPlan as nativeRun } from "./tauri";
vi.mock("./tauri", () => ({ runPlan: vi.fn() }));
afterEach(() => { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; vi.resetAllMocks(); });

// D-099, шаг 190: UI paths share this IPC boundary; mocks are not native execution.
describe("неподтверждённый отчёт на границе IPC", () => {
  const json = JSON.stringify({ goal: "цель", steps: [{ registry: "a" }, { registry: "b" }] });
  const ok = { goal: "цель", stopped: null, steps: [{ position: 1, registry: "a", status: "ok" }, { position: 2, registry: "b", status: "ok" }] };
  it.each([
    null, { ...ok, steps: [] }, { ...ok, steps: ok.steps.slice(0, 1) },
    { ...ok, steps: [ok.steps[1], ok.steps[0]] },
    { ...ok, steps: [ok.steps[0], { ...ok.steps[1], registry: "wrong" }] },
    { ...ok, steps: [ok.steps[0], { ...ok.steps[1], status: "failed" }] },
    { ...ok, stopped: "" },
  ])("отказывает при неполном или противоречивом ответе %o", async (report) => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(nativeRun).mockResolvedValue(report as never);
    await expect(runPlan(json, [])).rejects.toThrow(/Действия могли изменить данные/);
    expect(nativeRun).toHaveBeenCalledTimes(1);
  });
  it("передаёт полный успешный и остановленный отчёт без преобразования", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const stopped = { ...ok, steps: [], stopped: "отмена" };
    vi.mocked(nativeRun).mockResolvedValueOnce(ok as never).mockResolvedValueOnce(stopped as never);
    await expect(runPlan(json, [])).resolves.toEqual(ok);
    await expect(runPlan(json, [])).resolves.toEqual(stopped);
  });
});
