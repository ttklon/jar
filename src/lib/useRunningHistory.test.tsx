// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryRuns } from "../ipc";
import type { RunRecord } from "../ipc";
import { KEY } from "./missedWhileAway";
import { useRunningHistory } from "./useRunningHistory";

vi.mock("../ipc", () => ({ memoryRuns: vi.fn() }));

function run(patch: Partial<RunRecord> = {}): RunRecord {
  return { id: 1, kind: "plan", subject: "текущее дело", started_ms: Date.now() - 1000, finished_ms: null, outcome: "running", steps: [], ...patch };
}

function deferred() {
  let resolve!: (value: RunRecord[]) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<RunRecord[]>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  localStorage.clear();
  vi.mocked(memoryRuns).mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

/** D-050, шаг 161: ошибка истории — неизвестное состояние, не пустой список. */
describe("чтение истории для глобальной плашки", () => {
  it("ошибка после успеха скрывает старый статус и восстанавливается при повторе", async () => {
    vi.mocked(memoryRuns).mockResolvedValueOnce([run()]).mockRejectedValueOnce(new Error("база занята")).mockResolvedValueOnce([]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.readState).toBe("ready");
    expect(result.current.unfinished[0]?.subject).toBe("текущее дело");
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.readState).toBe("error");
    expect(result.current.unfinished).toEqual([]);
    expect(result.current.history).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.readState).toBe("ready");
    expect(result.current.unfinished).toEqual([]);
    expect(memoryRuns).toHaveBeenCalledTimes(3);
    expect(memoryRuns).toHaveBeenCalledWith(10);
  });

  // D-079, шаг 178: чтение и показ выборки не устанавливают отметку прочтения.
  it("при отказе скрывает снимок, после успеха показывает записи и не меняет старую отметку", async () => {
    localStorage.setItem(KEY, "12345");
    vi.mocked(memoryRuns).mockRejectedValueOnce(new Error("база занята")).mockResolvedValueOnce([
      run({ subject: "архив", outcome: "ok", finished_ms: Date.now() - 1000 }),
    ]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.readState).toBe("error");
    expect(result.current.history).toEqual([]);
    expect(localStorage.getItem(KEY)).toBe("12345");
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.readState).toBe("ready");
    expect(result.current.history[0]?.subject).toBe("архив");
    expect(localStorage.getItem(KEY)).toBe("12345");
    expect(result.current).not.toHaveProperty("dismissMissed");
  });

  it("снимок доступен и при недоступном localStorage", async () => {
    vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => { throw new Error("нет доступа"); });
    vi.mocked(memoryRuns).mockResolvedValueOnce([run({ outcome: "ok", finished_ms: 123 })]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.readState).toBe("ready");
    expect(result.current.history).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("запоздавший ответ не перезаписывает более новый успех или ошибку", async () => {
    const first = deferred();
    const second = deferred();
    vi.mocked(memoryRuns).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValueOnce([run({ subject: "новое" })]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => { vi.advanceTimersByTime(5000); });
    await act(async () => { second.reject(new Error("база занята")); });
    expect(result.current.readState).toBe("error");
    await act(async () => { first.resolve([run({ subject: "устарело" })]); });
    expect(result.current.readState).toBe("error");
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.readState).toBe("ready");
    expect(result.current.unfinished[0]?.subject).toBe("новое");
  });

  it("поздняя ошибка не прячет более свежий успех", async () => {
    const first = deferred();
    vi.mocked(memoryRuns).mockReturnValueOnce(first.promise).mockResolvedValueOnce([run({ subject: "свежее" })]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.unfinished[0]?.subject).toBe("свежее");
    await act(async () => { first.reject(new Error("поздняя ошибка")); });
    expect(result.current.readState).toBe("ready");
    expect(result.current.unfinished[0]?.subject).toBe("свежее");
  });

  it("в скрытой вкладке не опрашивает и не принимает прежние ответы", async () => {
    const pending = deferred();
    vi.mocked(memoryRuns).mockReturnValueOnce(pending.promise).mockResolvedValueOnce([run({ subject: "после возвращения" })]);
    const { result } = renderHook(() => useRunningHistory());
    const visibility = vi.mocked(Object.getOwnPropertyDescriptor(document, "visibilityState")!.get!);
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { pending.resolve([run({ subject: "старое" })]); vi.advanceTimersByTime(10_000); });
    expect(result.current.readState).toBe("loading");
    expect(memoryRuns).toHaveBeenCalledTimes(1);
    await act(async () => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(memoryRuns).toHaveBeenCalledTimes(2);
    expect(result.current.readState).toBe("ready");
    expect(result.current.unfinished[0]?.subject).toBe("после возвращения");
  });
});

// D-075, шаг 177: не выводить живое состояние, подтверждение или прогресс из истории.
describe("история не является текущим статусом", () => {
  it("сохраняет запись с ошибочным шагом как незавершённую, не делая предположения об ожидании", async () => {
    vi.mocked(memoryRuns).mockResolvedValueOnce([run({
      steps: [{ position: 0, tool: "x", ok: false, reason: "доступ запрещён", evidence: "" }],
    })]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.unfinished).toHaveLength(1);
    expect(result.current.unfinished[0]?.steps[0]?.reason).toBe("доступ запрещён");
    expect(result.current.inconsistent).toEqual([]);
    expect(result.current).not.toHaveProperty("waitingFor");
    expect(result.current).not.toHaveProperty("running");
  });
  it("видит отсутствие времени завершения при любом исходе и отдельно отмечает противоречие", async () => {
    vi.mocked(memoryRuns).mockResolvedValueOnce([
      run({ id: 1, outcome: "ok", finished_ms: null }),
      run({ id: 2, outcome: "running", finished_ms: Date.now() }),
      run({ id: 3, outcome: "failed", finished_ms: Date.now() }),
    ]);
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.unfinished.map((entry) => entry.id)).toEqual([1]);
    expect(result.current.inconsistent.map((entry) => entry.id)).toEqual([2]);
  });
  // D-076, шаг 177: при заполненном лимите неизвестно, сколько записей не попало.
  it("при 10 записях ставит флаг предела и снимает его после повторного чтения 9", async () => {
    const rows = Array.from({ length: 10 }, (_, id) => run({ id, outcome: "ok", finished_ms: Date.now() }));
    vi.mocked(memoryRuns).mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(0, 9));
    const { result } = renderHook(() => useRunningHistory());
    await act(async () => {});
    expect(result.current.atLimit).toBe(true);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(result.current.atLimit).toBe(false);
  });
});
