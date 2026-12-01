// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RunRecord } from "./ipc/types";
import { KEY } from "./lib/missedWhileAway";
import { WELCOME_KEY } from "./lib/firstRun";

/** Шаг 178: браузерный адаптер не отдаёт историю, поэтому записи в этом тесте
 * подменены. Тест проверяет интерфейс по полученным данным, а не саму базу. */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
}));

/** Запись с отметкой завершения; присутствие человека неизвестно. */
function away(subject: string, outcome: string, finishedAgo: number): RunRecord {
  return {
    id: Math.random(),
    kind: "plan",
    subject,
    started_ms: Date.now() - finishedAgo - 1000,
    finished_ms: Date.now() - finishedAgo,
    outcome,
    steps: [],
    session: "",
  };
}

let runs: RunRecord[] = [];
let globalReadFails = false;

vi.mock("./ipc", async () => {
  const actual = await vi.importActual<typeof import("./ipc")>("./ipc");
  return {
    ...actual,
    isTauri: () => false,
    memoryRuns: async (limit: number) => {
      if (globalReadFails && limit === 10) throw new Error("база занята");
      return runs;
    },
    engineStatus: async () => ({ found: false, program: null, search_dir: "", running: false, port: null, pid: null }),
  };
});

beforeEach(() => {
  runs = [];
  globalReadFails = false;
  globalThis.localStorage?.clear?.();
  globalThis.localStorage?.setItem?.(WELCOME_KEY, "1");
});

afterEach(() => {
  cleanup();
  globalThis.localStorage?.clear?.();
});

const loaded = () =>
  waitFor(() => expect(screen.getByRole("button", { name: "Держать и говорить" })).toBeTruthy(), {
    timeout: 4000,
  });

describe("выборка истории (шаг 178)", () => {
  // D-078: выборка не доказывает, что человек отсутствовал или что запись новая для него.
  it("показывает записи независимо от старой отметки и не заявляет об отсутствии человека", async () => {
    localStorage.setItem(KEY, String(Date.now() + 60_000));
    runs = [away("раскладка папки «Загрузки»", "ok", 30_000)];
    render(<App />);
    const summary = await screen.findByText("Записи с отметкой завершения (1)");
    fireEvent.click(summary);
    expect(screen.getByText(/раскладка папки «Загрузки» — записан итог «ok»/)).toBeTruthy();
    expect(screen.getByText(/история может быть неполной/i)).toBeTruthy();
    expect(screen.queryByText(/пока вас не было/i)).toBeNull();
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  // D-079: при полном лимите нельзя автоматически пометить выборку и невидимое прочитанными.
  it("не записывает отметку при показе и закрытии выборки", async () => {
    const old = String(Date.now() - 60_000);
    localStorage.setItem(KEY, old);
    runs = Array.from({ length: 10 }, (_, id) => ({ ...away(`запись ${id}`, "ok", 30_000), id }));
    render(<App />);
    const summary = await screen.findByText("Записи с отметкой завершения (10)");
    fireEvent.click(summary);
    fireEvent.click(summary);
    expect(localStorage.getItem(KEY)).toBe(old);
    expect(screen.queryByText(/пока вас не было/i)).toBeNull();
  });

  it("отказы, отмены и неизвестные итоги не пропадают и не называются успехом", async () => {
    runs = [
      { ...away("отчёт", "failed", 10_000), id: 1 },
      { ...away("копия", "cancelled", 20_000), id: 2 },
      { ...away("план", "stopped", 30_000), id: 3 },
      { ...away("новое", "неизвестно", 40_000), id: 4 },
    ];
    render(<App />);
    fireEvent.click(await screen.findByText("Записи с отметкой завершения (4)"));
    expect(screen.getByText("отчёт — записана ошибка")).toBeTruthy();
    expect(screen.getByText("копия — записана отмена")).toBeTruthy();
    expect(screen.getByText("план — записана остановка; причина не указана в итоге")).toBeTruthy();
    expect(screen.getByText("новое — неизвестный итог")).toBeTruthy();
  });

  /** D-050, шаг 161: отказ виден на любом экране, не исчезает вместе с делом. */
  it("ошибка чтения статуса дел видна при переходе на другой экран", async () => {
    globalReadFails = true;
    render(<App />);
    await loaded();
    expect(await screen.findByText(/состояние текущих дел неизвестно/)).toBeTruthy();
    const nav = screen.getByRole("navigation");
    const settings = Array.from(nav.querySelectorAll("button")).find((button) => button.textContent?.includes("Настройки"));
    expect(settings).toBeTruthy();
    fireEvent.click(settings!);
    expect(screen.getByText(/состояние текущих дел неизвестно/)).toBeTruthy();
  });

  it("незавершённая запись скрывается после отказа чтения и возвращается при успехе", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    runs = [{ ...away("особое текущее дело", "running", 10_000), finished_ms: null }];
    render(<App />);
    expect(await screen.findByText("особое текущее дело")).toBeTruthy();
    globalReadFails = true;
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText(/состояние текущих дел неизвестно/)).toBeTruthy();
    expect(screen.queryByText("особое текущее дело")).toBeNull();
    globalReadFails = false;
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText("особое текущее дело")).toBeTruthy();
    expect(screen.queryByText(/состояние текущих дел неизвестно/)).toBeNull();
    visibility.mockRestore();
  });

  // D-075, шаг 177: даже старая запись с ошибочным шагом не становится живым ожиданием.
  it("не выводит ожидание или прогресс из незавершённой истории", async () => {
    runs = [{ ...away("незавершённый архив", "running", 10_000), finished_ms: null,
      steps: [{ position: 0, tool: "x", ok: false, reason: "доступ запрещён", evidence: "" }] }];
    render(<App />);
    const strip = within(await screen.findByRole("status", { name: "Записи истории" }));
    expect(strip.getByText("незавершённый архив")).toBeTruthy();
    expect(strip.getByText(/не подтверждение, что дело сейчас выполняется или ждёт ответа/i)).toBeTruthy();
    expect(strip.queryByText(/шаг \d+ из|ждёт вашего ответа|дело идёт/)).toBeNull();
  });

  // D-076, шаг 177: достигнутый предел виден человеку даже без незавершённых записей.
  it("называет предел 10 записей и убирает предупреждение после уменьшения выборки", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    runs = Array.from({ length: 10 }, (_, id) => ({ ...away(`запись ${id}`, "ok", 10_000), id }));
    render(<App />);
    expect(await screen.findByText(/достигнут предел выборки/i)).toBeTruthy();
    runs = runs.slice(0, 9);
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(screen.queryByText(/достигнут предел выборки/i)).toBeNull());
    visibility.mockRestore();
  });

  it("нечего показывать — плашки нет вовсе", async () => {
    runs = [];
    render(<App />);
    await loaded();
    expect(screen.queryByText(/пока вас не было/i)).toBeNull();
    expect(screen.queryByText(/Записи с отметкой завершения/)).toBeNull();
  });
});

// Импорт внизу: `vi.mock` поднимается, а `App` должен получить уже подменённый модуль.
import { App } from "./app";
