// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EveryDayCard, doneOf } from "./EveryDayCard";
import { memoryRuns, scheduleAdd, schedules } from "../ipc";
import type { RunRecord } from "../ipc";

/**
 * «Каждый день в это время» (шаги 332/329).
 *
 * Два дефекта, которые закрывает правило: форма расписания («настройте крон») и
 * тихий запуск в первый месяц.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

let runs: RunRecord[] = [];
let added: { what: string; cadence: string; minute: number }[] = [];

vi.mock("../ipc", () => ({
  isTauri: () => true,
  memoryRuns: vi.fn(async () => runs),
  schedules: vi.fn(async () => []),
  scheduleAdd: vi.fn(async (what: string, cadence: string, minute: number) => {
    added.push({ what, cadence, minute });
    return [{ id: "1", what, cadence, minute, paused: false, policy: "ask", when: "каждый день" }];
  }),
}));

afterEach(() => {
  cleanup();
  runs = [];
  added = [];
  vi.mocked(memoryRuns).mockReset().mockImplementation(async () => runs);
  vi.mocked(scheduleAdd).mockClear();
  vi.mocked(schedules).mockReset().mockResolvedValue([]);
});

function run(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 1,
    kind: "tool",
    subject: "уборка загрузок",
    started_ms: new Date(2026, 10, 20, 9, 12).getTime(),
    finished_ms: new Date(2026, 10, 20, 9, 13).getTime(),
    outcome: "ok",
    steps: [{ position: 1, tool: "files|удалить|загрузки", ok: true, reason: "", evidence: "C:\\Users\\me\\Downloads" }],
    ...patch,
  };
}

describe("карточка «Каждый день»", () => {
  it("без выполненного дела кнопки нет: пустой список — не место для формы", async () => {
    render(<EveryDayCard />);
    expect(
      await screen.findByText(/среди полученных записей нет успешно завершённого дела с шагами/),
    ).toBeTruthy();
  });

  it("ошибка истории не выдаётся за пустую; повтор читает заново", async () => {
    vi.mocked(memoryRuns).mockRejectedValueOnce(new Error("база занята"));
    render(<EveryDayCard />);
    expect(await screen.findByText(/Не удалось прочитать историю запусков/)).toBeTruthy();
    expect(screen.queryByText(/среди полученных записей нет/)).toBeNull();
    runs = [run()];
    fireEvent.click(screen.getByRole("button", { name: "Попробовать снова" }));
    expect(await screen.findByRole("button", { name: /Каждый день в/ })).toBeTruthy();
  });

  it("время берётся из дела, а не из «круглого» часа", async () => {
    runs = [run()];
    render(<EveryDayCard />);
    // Дело было в 09:12 — правило будет в 09:12.
    expect(await screen.findByText(/каждый день в 09:12: уборка загрузок/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Каждый день в 09:12" })).toBeTruthy();
  });

  it("путь в деле назван заранее: файла завтра может не быть", async () => {
    runs = [run()];
    render(<EveryDayCard />);
    expect(
      await screen.findByText(/запись шага похожа на путь.*не сохраняется как параметр расписания/),
    ).toBeTruthy();
  });

  /** D-045, шаг 158: нажатие сохраняет именно показанные название и минуту. */
  it("нажатие сохраняет показанное время и название, а не момент нажатия и подпись", async () => {
    runs = [run()];
    render(<EveryDayCard />);
    fireEvent.click(await screen.findByRole("button", { name: /Каждый день в/ }));

    await waitFor(() => expect(added.length).toBe(1));
    expect(added[0]).toEqual({ what: "уборка загрузок", cadence: "daily", minute: 9 * 60 + 12 });
    expect(await screen.findByText(/описание расписания сохранено/)).toBeTruthy();
    expect(screen.getAllByText(/Автоматический запуск пока не подключён/).length).toBeGreaterThan(0);
  });

  /** D-044, шаг 157: неоднозначная замена не провоцирует повтор без чтения. */
  it("после неподтверждённой записи не повторяет её до чтения списка", async () => {
    runs = [run()];
    vi.mocked(scheduleAdd).mockRejectedValueOnce("не удалось проверить файл после замены: ошибка; изменение могло сохраниться, перечитайте список перед повтором");
    vi.mocked(schedules).mockRejectedValueOnce("ошибка чтения").mockResolvedValueOnce([]);
    render(<EveryDayCard />);
    const action = await screen.findByRole("button", { name: /Каждый день в/ }) as HTMLButtonElement;
    fireEvent.click(action);
    await screen.findByText(/изменение могло сохраниться/);
    expect(action.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Прочитать список расписаний" }));
    await screen.findByText("ошибка чтения");
    expect(action.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Прочитать список расписаний" }));
    await screen.findByText(/Список расписаний перечитан/);
    expect(action.disabled).toBe(false);
    expect(scheduleAdd).toHaveBeenCalledTimes(1);
  });

  it("родитель блокирует повтор до своего успешного перечитывания", async () => {
    runs = [run()];
    vi.mocked(scheduleAdd).mockRejectedValueOnce("не удалось подтвердить замену файла: ошибка; изменение могло сохраниться, перечитайте список перед повтором");
    const report = vi.fn();
    const { rerender } = render(<EveryDayCard canEdit onScheduleError={report} />);
    const action = await screen.findByRole("button", { name: /Каждый день в/ }) as HTMLButtonElement;
    fireEvent.click(action);
    await waitFor(() => expect(report).toHaveBeenCalledOnce());
    rerender(<EveryDayCard canEdit={false} onScheduleError={report} />);
    expect(action.disabled).toBe(true);
    rerender(<EveryDayCard canEdit onScheduleError={report} />);
    await waitFor(() => expect(action.disabled).toBe(false));
  });

  it("передаёт сохранённый список родительскому экрану", async () => {
    runs = [run()];
    const changed = vi.fn();
    render(<EveryDayCard onSchedulesChanged={changed} />);
    fireEvent.click(await screen.findByRole("button", { name: /Каждый день в/ }));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(changed.mock.calls[0]?.[0]).toHaveLength(1);
  });

  /** D-046, шаг 158: успешный запуск не доказывает согласие человека. */
  it("показывает успех записи, не выдавая его за подтверждение каждого шага", () => {
    expect(doneOf(run({ outcome: "denied" })).completed).toBe(false);
    expect(doneOf(run({ finished_ms: null })).completed).toBe(false);
    expect(doneOf(run({ steps: [{ position: 1, tool: "x", ok: false, reason: "", evidence: "" }] })).completed).toBe(false);
    expect(doneOf(run()).completed).toBe(true);
    expect(doneOf(run())).not.toHaveProperty("confirmed");
  });

  it("цифры доверия явно названы примером, а не данными расписания", async () => {
    runs = [run()];
    render(<EveryDayCard />);
    const summary = await screen.findByText("Пример правил доверия — не сведения об этом расписании");
    fireEvent.click(summary);
    expect(screen.getByText(/пример первого месяца:/)).toBeTruthy();
    expect(screen.getByText(/пример: показано 5 раз/)).toBeTruthy();
  });

  it("отказывает при неизвестном времени, не создавая безымянную кнопку", async () => {
    runs = [run({ started_ms: NaN })];
    render(<EveryDayCard />);
    await screen.findByText(/время начала дела неизвестно/);
    expect(screen.queryByRole("button", { name: /Каждый день в/ })).toBeNull();
    expect(scheduleAdd).not.toHaveBeenCalled();
  });

  it("пропускает незавершённый или частично неудачный запуск", async () => {
    runs = [run({ id: 2, finished_ms: null }), run()];
    render(<EveryDayCard />);
    await screen.findByText(/каждый день в 09:12: уборка загрузок/);
    fireEvent.click(screen.getByRole("button", { name: "Каждый день в 09:12" }));
    await waitFor(() => expect(scheduleAdd).toHaveBeenCalledOnce());
  });

});
