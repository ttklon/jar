// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { planCheckpoint } from "./index";
import { planCheckpoint as nativeCheckpoint } from "./tauri";

vi.mock("./tauri", () => ({ planCheckpoint: vi.fn() }));
afterEach(() => { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; vi.resetAllMocks(); });

describe("D-087: точка продолжения на границе IPC", () => {
  it("ошибка ядра остаётся ошибкой и не превращается в null", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(nativeCheckpoint).mockRejectedValue(new Error("база недоступна"));
    await expect(planCheckpoint("цель", 3)).rejects.toThrow("база недоступна");
    expect(nativeCheckpoint).toHaveBeenCalledWith("цель", 3);
  });
  it.each([null, 2])("ответ ядра %s передаётся без изменений", async (value) => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(nativeCheckpoint).mockResolvedValue(value);
    await expect(planCheckpoint("цель", 3)).resolves.toBe(value);
  });
  it("браузер не выдаёт отсутствие ядра за отсутствие точки", async () => {
    await expect(planCheckpoint("цель", 3)).rejects.toThrow(/память запусков недоступна/);
  });
});
