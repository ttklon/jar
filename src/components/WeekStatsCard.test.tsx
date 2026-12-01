// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { isTauri, memoryRuns } from "../ipc";
import { WeekStatsCard, summaryOf, toDeeds } from "./WeekStatsCard";

/**
 * Шаг 44: «как у меня дела» — числа за неделю, а не процент плана.
 *
 * Два модуля говорили об одном (myStats и weekCounters); здесь проверяется
 * сводка и то, что отмены не выдают себя за отказы.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

vi.mock("../ipc", () => ({
  memoryRuns: vi.fn().mockResolvedValue([]),
  isTauri: vi.fn().mockReturnValue(true),
}));

afterEach(() => { cleanup(); vi.mocked(isTauri).mockReturnValue(true); });

const now = new Date(2026, 10, 20, 12).getTime();

describe("как у меня дела", () => {
  it("отмена не считается отказом", () => {
    const deeds = toDeeds([
      { started_ms: now, outcome: "ok", finished_ms: now + 1 },
      { started_ms: now, outcome: "cancelled", finished_ms: now + 1 },
      { started_ms: now, outcome: "failed", finished_ms: now + 1 },
    ]);
    const got = summaryOf(
      [
        { started_ms: now, outcome: "ok", finished_ms: now + 1 },
        { started_ms: now, outcome: "cancelled", finished_ms: now + 1 },
        { started_ms: now, outcome: "failed", finished_ms: now + 1 },
      ],
      now,
    );
    expect([got.now.done, got.now.failed, got.now.cancelled]).toEqual([1, 1, 1]);
    expect(deeds).toHaveLength(3);
  });

  it("сэкономленное время не выдумывается: его нет, и строка не появляется", () => {
    const got = summaryOf([{ started_ms: now, outcome: "ok", finished_ms: now + 1 }], now);
    expect(got.now.savedMs).toBeNull();
    expect(got.now.said).not.toMatch(/сэкономлено/);
  });

  it("пустая неделя — «нечего считать», а не аккуратный ноль", () => {
    const got = summaryOf([], now);
    expect(got.now.said).toBe("среди полученных записей нет запусков за неделю");
  });

  it("ошибка чтения завершает ожидание, повтор получает данные", async () => {
    vi.mocked(memoryRuns).mockRejectedValueOnce(new Error("база занята")).mockResolvedValueOnce([]);
    render(<WeekStatsCard />);
    expect(await screen.findByText(/Не удалось прочитать историю запусков/)).toBeTruthy();
    expect(screen.queryByText(/считаю за неделю/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Попробовать снова" }));
    expect(await screen.findByText(/среди полученных записей нет запусков за неделю/)).toBeTruthy();
  });

  it("карточка называет себя и не показывает процентов", () => {
    render(<WeekStatsCard />);
    expect(screen.getByText("Как у меня дела")).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });
});

// D-073, шаг 176: записанный исход и время завершения проверяются точно, а не по префиксу.
describe("неизвестные и незавершённые результаты", () => {
  it("не называет успехом остановленные, незавершённые и неизвестные запуски", () => {
    const outcomes = ["ok", "failed", "denied", "cancelled", "stopped", "running", "ok-but-failed", "novel", "ok"];
    const runs = outcomes.map((outcome, i) => ({ started_ms: now, outcome, finished_ms: i === 5 || i === 8 ? null : now + 1 }));
    const got = summaryOf(runs, now);
    expect([got.now.done, got.now.failed, got.now.cancelled, got.now.stopped, got.now.unfinished, got.now.unknown]).toEqual([1, 2, 1, 1, 2, 2]);
    expect(got.now.said).toContain("с итогом «ok» 1");
    expect(got.now.said).toContain("остановлено 1");
    expect(got.now.said).toContain("без завершения в истории 2");
    expect(got.now.said).toContain("неизвестный исход 2");
  });

  it("показывает неизвестный исход и незавершённую запись на самой карточке", async () => {
    const at = Date.now();
    const runs = [
      { started_ms: at, outcome: "stopped", finished_ms: at },
      { started_ms: at, outcome: "running", finished_ms: null },
      { started_ms: at, outcome: "новый-статус", finished_ms: at },
    ];
    vi.mocked(memoryRuns).mockResolvedValueOnce(runs as Awaited<ReturnType<typeof memoryRuns>>);
    render(<WeekStatsCard />);
    expect(await screen.findByText(/с итогом «ok» 0, остановлено 1, без завершения в истории 1, неизвестный исход 1/)).toBeTruthy();
    expect(screen.getByText(/не независимая проверка результата/)).toBeTruthy();
  });

  it("незавершённая запись running не означает, что процесс ещё работает", () => {
    const got = summaryOf([{ started_ms: now, outcome: "running", finished_ms: null }], now);
    expect(got.now.said).toContain("без завершения в истории 1");
    expect(got.now.said).not.toContain("сейчас выполняется");
  });
});

// D-074, шаг 176: граница недель и неполная выборка не должны подменять полный отчёт.
describe("предел выборки и периоды", () => {
  const week = 7 * 86_400_000;
  const run = (at: number) => ({ started_ms: at, outcome: "ok", finished_ms: at + 1 });
  it("не считает границу дважды и не считает запуск из будущего", () => {
    const got = summaryOf([run(now - week), run(now + 1)], now);
    expect(got.now.total).toBe(1);
    expect(got.said).toContain("за прошлую неделю записей не найдено");
  });
  it("при 100 записях не сравнивает неполные недели, при 99 сравнивает", () => {
    const runs = Array.from({ length: 100 }, () => run(now));
    expect(summaryOf(runs.slice(0, 99), now).limited).toBe(false);
    const got = summaryOf(runs, now);
    expect(got.limited).toBe(true);
    expect(got.now.total).toBe(100);
    expect(got.said).toContain("Сравнение недель недоступно");
  });
  it("показывает снимок и обновляет его по кнопке", async () => {
    const at = Date.now();
    const records = [run(at)] as Awaited<ReturnType<typeof memoryRuns>>;
    vi.mocked(memoryRuns).mockResolvedValueOnce(records).mockResolvedValueOnce([]);
    render(<WeekStatsCard />);
    expect(await screen.findByText(/1 запуск за неделю, с итогом «ok» 1/)).toBeTruthy();
    expect(screen.getByText(/на момент чтения/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Обновить сводку" }));
    expect(await screen.findByText(/среди полученных записей нет запусков за неделю/)).toBeTruthy();
    expect(screen.queryByText(/1 запуск за неделю, с итогом «ok» 1/)).toBeNull();
  });
  it("на карточке явно указывает предел и не выдаёт срез за полное сравнение", async () => {
    const runs = Array.from({ length: 100 }, () => run(Date.now()));
    vi.mocked(memoryRuns).mockResolvedValueOnce(runs as Awaited<ReturnType<typeof memoryRuns>>);
    render(<WeekStatsCard />);
    expect(await screen.findByText(/показаны только последние 100 записей/i)).toBeTruthy();
    expect(screen.getByText(/сравнение недель недоступно/i)).toBeTruthy();
    expect(screen.getByText(/история может быть неполной/i)).toBeTruthy();
    expect(vi.mocked(memoryRuns)).toHaveBeenLastCalledWith(100);
  });
  it("в браузере не выдаёт отсутствие памяти за пустую историю", () => {
    vi.mocked(isTauri).mockReturnValueOnce(false);
    vi.mocked(memoryRuns).mockClear();
    render(<WeekStatsCard />);
    expect(screen.getByText(/в браузере история запусков приложения недоступна/i)).toBeTruthy();
    expect(screen.queryByText(/среди полученных записей нет запусков за неделю/i)).toBeNull();
    expect(memoryRuns).not.toHaveBeenCalled();
  });
});
