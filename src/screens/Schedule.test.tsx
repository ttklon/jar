// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Schedule } from "./Schedule";
import { schedules, scheduleAdd, whenThenRules, whenThenAdd, whenThenSetOn } from "../ipc";
import type { RunRecord } from "../ipc";

/**
 * Экран «Расписание» (шаги 321 и 327).
 *
 * Проверяется глазами человека: фразу говорят словами, непонятная фраза не
 * превращается в правило, список приходит из ядра, пауза и отмена стоят на
 * строке и объясняются словами.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

type Row = { id: string; what: string; cadence: string; minute: number; paused: boolean; policy: string; when: string };

type RuleRow = { id: string; kind: string; when: string; then: string; risky: boolean; on: boolean; fired: number };

let rows: Row[] = [];
let rules: RuleRow[] = [];
let recentRuns: RunRecord[] = [];
const tauri = vi.fn(() => true);

vi.mock("../ipc", () => ({
  isTauri: () => tauri(),
  // «Каждый день» ищет последнее выполненное дело — без дел кнопки нет, и это
  // правильное поведение, а не ошибка мока.
  memoryRuns: async () => recentRuns,
  schedules: vi.fn(async () => rows),
  scheduleAdd: vi.fn(async (what: string, cadence: string, minute: number) => {
    const when = cadence === "hourly" ? "каждый час в :00" : `каждый день в ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    rows = [...rows, { id: `${cadence}:${minute}:${what}`, what, cadence, minute, paused: false, policy: "ask", when }];
    return rows;
  }),
  whenThenRules: vi.fn(async () => rules),
  whenThenAdd: vi.fn(async (kind: string, when: string, then: string, risky: boolean) => {
    rules = [...rules, { id: `${kind}:${when}:${then}`, kind, when, then, risky, on: true, fired: 0 }];
    return rules;
  }),
  whenThenSetOn: vi.fn(async (id: string, on: boolean) => {
    rules = rules.map((rule) => (rule.id === id ? { ...rule, on } : rule));
    return rules;
  }),
  whenThenRemove: async (id: string) => {
    rules = rules.filter((rule) => rule.id !== id);
    return rules;
  },
  schedulePolicy: async (id: string, policy: string) => {
    rows = rows.map((row) => (row.id === id ? { ...row, policy } : row));
    return rows;
  },
  schedulePause: async (id: string, paused: boolean) => {
    rows = rows.map((row) => (row.id === id ? { ...row, paused } : row));
    return rows;
  },
  scheduleRemove: async (id: string) => {
    rows = rows.filter((row) => row.id !== id);
    return rows;
  },
}));

beforeEach(() => {
  rows = [];
  rules = [];
  recentRuns = [];
  tauri.mockReturnValue(true);
  vi.mocked(whenThenRules).mockReset().mockImplementation(async () => rules);
  vi.mocked(whenThenAdd).mockReset().mockImplementation(async (kind, when, then, risky) => {
    rules = [...rules, { id: `${kind}:${when}:${then}`, kind, when, then, risky, on: true, fired: 0 }];
    return rules;
  });
  vi.mocked(whenThenSetOn).mockReset().mockImplementation(async (id, on) => {
    rules = rules.map((rule) => (rule.id === id ? { ...rule, on } : rule));
    return rules;
  });
  vi.mocked(schedules).mockReset().mockImplementation(async () => rows);
  vi.mocked(scheduleAdd).mockReset().mockImplementation(async (what, cadence, minute) => {
    const when = cadence === "hourly" ? "каждый час в :00" : `каждый день в ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    rows = [...rows, { id: `${cadence}:${minute}:${what}`, what, cadence, minute, paused: false, policy: "ask", when }];
    return rows;
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("экран расписания", () => {
  it("пустой список говорит об этом словами, а не пустым экраном", async () => {
    render(<Schedule />);
    expect(await screen.findByText(/расписаний нет: скажите «каждый день в 9/)).toBeTruthy();
  });

  /** D-039, шаг 155: отказ чтения не похож на пустой список и не разрешает запись. */
  it("ошибка чтения не показывает пустоту, сохраняет ввод и разрешает повтор", async () => {
    vi.mocked(schedules).mockRejectedValueOnce("файл расписаний повреждён или имеет неверный формат: ошибка")
      .mockResolvedValueOnce([{ id: "old", what: "старое дело", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" }]);
    render(<Schedule />);
    fireEvent.change(screen.getByLabelText("расписание фразой"), { target: { value: "каждый день в 9 — отчёт" } });
    await screen.findByText(/Не удалось прочитать расписания/);
    expect(screen.queryByText(/расписаний нет: скажите/)).toBeNull();
    expect((screen.getByRole("button", { name: "добавить" }) as HTMLButtonElement).disabled).toBe(true);
    expect(scheduleAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Прочитать расписания снова"));
    await screen.findByText(/старое дело/);
    expect((screen.getByLabelText("расписание фразой") as HTMLInputElement).value).toBe("каждый день в 9 — отчёт");
    expect((screen.getByRole("button", { name: "добавить" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("отказ чтения во время записи скрывает устаревший список и не теряет фразу", async () => {
    rows = [{ id: "old", what: "старое дело", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" }];
    vi.mocked(scheduleAdd).mockRejectedValueOnce("не удалось прочитать файл расписаний: доступ запрещён");
    render(<Schedule />);
    await screen.findByText(/старое дело/);
    fireEvent.change(screen.getByLabelText("расписание фразой"), { target: { value: "каждый день в 10 — отчёт" } });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));
    await screen.findByText(/Не удалось прочитать расписания/);
    expect(screen.queryByText(/старое дело/)).toBeNull();
    expect((screen.getByLabelText("расписание фразой") as HTMLInputElement).value).toBe("каждый день в 10 — отчёт");
    fireEvent.click(screen.getByText("Прочитать расписания снова"));
    await screen.findByText(/старое дело/);
  });

  /** D-044, шаг 157: после неподтверждённой замены нельзя считать старый список актуальным. */
  it("неподтверждённая замена расписаний требует перечитать список перед повтором", async () => {
    rows = [{ id: "old", what: "старое дело", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" }];
    vi.mocked(scheduleAdd).mockRejectedValueOnce("не удалось проверить файл после замены: ошибка; изменение могло сохраниться, перечитайте список перед повтором");
    render(<Schedule />);
    await screen.findByText(/старое дело/);
    fireEvent.change(screen.getByLabelText("расписание фразой"), { target: { value: "каждый день в 10 — отчёт" } });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));
    await screen.findByText(/Итог изменения расписаний неизвестен/);
    expect(screen.queryByText(/старое дело/)).toBeNull();
    expect((screen.getByRole("button", { name: "добавить" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("расписание фразой") as HTMLInputElement).value).toBe("каждый день в 10 — отчёт");
    fireEvent.click(screen.getByText("Прочитать расписания снова"));
    await screen.findByText(/старое дело/);
  });

  it("честно сообщает, что автоматический запуск расписаний ещё не подключён", () => {
    render(<Schedule />);
    expect(screen.getByText(/автоматический запуск пока не подключён/)).toBeTruthy();
  });

  /** D-045, шаг 158: настоящая карточка обновляет список тем, что сохранило ядро. */
  it("карточка из прошлого дела сохраняет показанное время и обновляет список", async () => {
    recentRuns = [{
      id: 1, kind: "plan", subject: "уборка загрузок",
      started_ms: new Date(2026, 10, 20, 9, 12).getTime(),
      finished_ms: new Date(2026, 10, 20, 9, 13).getTime(), outcome: "ok", session: "",
      steps: [{ position: 1, tool: "files|читать|папку", ok: true, reason: "", evidence: "filesystem" }],
    }];
    render(<Schedule />);
    await screen.findByText(/расписаний нет: скажите/);
    const action = await screen.findByRole("button", { name: "Каждый день в 09:12" });
    fireEvent.click(action);
    await waitFor(() => expect(scheduleAdd).toHaveBeenCalledWith("уборка загрузок", "daily", 552));
    expect(await screen.findByText(/09:12 — уборка загрузок \[включено\]/)).toBeTruthy();
    expect(rows[0]?.what).toBe("уборка загрузок");
    expect(rows[0]?.minute).toBe(552);
  });

  it("фраза человека становится расписанием и подтверждается словами", async () => {
    render(<Schedule />);
    await screen.findByText(/расписаний нет/);

    fireEvent.change(screen.getByLabelText("расписание фразой"), {
      target: { value: "каждый день в 9 — отчёт о диске" },
    });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/добавлено: каждый день в 09:00 — отчёт о диске/));
    // Список показывает то же, что вернуло ядро (подпись строки — словами правила).
    expect(screen.getByText(/\[включено\]; последний раз ещё не запускалось/)).toBeTruthy();
    expect(screen.getByText(/всего 1, на паузе 0/)).toBeTruthy();
  });

  it("непонятная фраза — вопрос, а не правило, которое молча не сработает", async () => {
    render(<Schedule />);
    await screen.findByText(/расписаний нет/);

    fireEvent.change(screen.getByLabelText("расписание фразой"), { target: { value: "отчёт о диске" } });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/не понял, когда/));
    expect(rows).toHaveLength(0);
  });

  it("пауза и отмена стоят на строке и объясняются словами", async () => {
    rows = [{ id: "daily:540:отчёт", what: "отчёт о диске", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" }];
    render(<Schedule />);
    await screen.findByText(/\[включено\]; последний раз ещё не запускалось/);

    fireEvent.click(screen.getByRole("button", { name: "пауза" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/на паузе: срабатывать не будет/));
    expect(screen.getByText(/на паузе 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "отменить: отчёт о диске" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/отменено: «отчёт о диске»/));
    expect(rows).toHaveLength(0);
  });

  it("в браузере не обещает расписание: список ведёт приложение", async () => {
    tauri.mockReturnValue(false);
    render(<Schedule />);
    expect(await screen.findByText(/в браузере расписаний нет/)).toBeTruthy();
  });

  it("пропуск при сне решается у дела, и выбор виден", async () => {
    rows = [
      { id: "daily:540:отчёт", what: "отчёт о диске", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" },
    ];
    render(<Schedule />);
    await screen.findByText(/\[включено\]/);

    // По умолчанию — «спрошу»: первый пропуск даёт вопрос, а не догадку.
    const choice = screen.getByLabelText("если компьютер спал: отчёт о диске") as HTMLSelectElement;
    expect(choice.value).toBe("ask");

    fireEvent.change(choice, { target: { value: "catchUp" } });

    // Слова правила `catchUp`: сколько пропущено и что будет — «один раз»,
    // а не семь отчётов после отпуска.
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/пропущено 1, сделаю один раз/));
    expect(rows[0]!.policy).toBe("catchUp");
  });
});

describe("правила «когда …, тогда …»", () => {
  /** D-042, шаг 156: не выдаём ошибку файла правил за отсутствие правил. */
  it("ошибка чтения правил видна отдельно от расписаний; повтор сохраняет ввод", async () => {
    vi.mocked(whenThenRules).mockRejectedValueOnce("файл правил повреждён или имеет неверный формат: ошибка")
      .mockResolvedValueOnce([{ id: "old", kind: "app", when: "откроется chrome", then: "старая задача", risky: false, on: true, fired: 0 }]);
    render(<Schedule />);
    fireEvent.change(screen.getByLabelText("правило когда тогда"), { target: { value: "когда 18:00, тогда отчёт" } });
    await screen.findByText(/Не удалось прочитать правила/);
    expect(screen.queryByText(/правил нет: можно сохранить описание/)).toBeNull();
    expect((screen.getByRole("button", { name: "добавить правило" }) as HTMLButtonElement).disabled).toBe(true);
    expect(whenThenAdd).not.toHaveBeenCalled();
    expect(await screen.findByText(/расписаний нет: скажите/)).toBeTruthy();
    fireEvent.click(screen.getByText("Прочитать правила снова"));
    await screen.findByText(/включено — старая задача/);
    expect((screen.getByLabelText("правило когда тогда") as HTMLInputElement).value).toBe("когда 18:00, тогда отчёт");
    expect((screen.getByRole("button", { name: "добавить правило" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("отказ чтения при изменении скрывает старый список до повтора", async () => {
    rules = [{ id: "old", kind: "app", when: "откроется chrome", then: "старая задача", risky: false, on: true, fired: 0 }];
    vi.mocked(whenThenSetOn).mockRejectedValueOnce("не удалось прочитать файл правил: доступ запрещён");
    render(<Schedule />);
    await screen.findByText(/включено — старая задача/);
    fireEvent.click(screen.getByText("выключить"));
    await screen.findByText(/Не удалось прочитать правила/);
    expect(screen.queryByText(/включено — старая задача/)).toBeNull();
    fireEvent.click(screen.getByText("Прочитать правила снова"));
    await screen.findByText(/включено — старая задача/);
  });

  it("неподтверждённая замена правил требует перечитать список", async () => {
    rules = [{ id: "old", kind: "app", when: "откроется chrome", then: "старая задача", risky: false, on: true, fired: 0 }];
    vi.mocked(whenThenSetOn).mockRejectedValueOnce("не удалось подтвердить замену файла: ошибка; изменение могло сохраниться, перечитайте список перед повтором");
    render(<Schedule />);
    await screen.findByText(/включено — старая задача/);
    fireEvent.click(screen.getByText("выключить"));
    await screen.findByText(/Итог изменения правил неизвестен/);
    expect(screen.queryByText(/включено — старая задача/)).toBeNull();
    expect((screen.getByRole("button", { name: "добавить правило" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("Прочитать правила снова"));
    await screen.findByText(/включено — старая задача/);
  });

  /** D-043, шаг 156: хранение правила — не подключённый запуск или подтверждение. */
  it("говорит, что события, запуск и подтверждение опасных действий не подключены", async () => {
    render(<Schedule />);
    expect(screen.getByText(/отслеживание событий и запуск пока не подключены/)).toBeTruthy();
    expect(screen.getByText(/Подтверждение опасных действий при запуске тоже пока не подключено/)).toBeTruthy();
  });

  it("правило по событию добавляется и называется словами", async () => {
    render(<Schedule />);
    await screen.findByText(/правил нет: можно сохранить описание/);

    fireEvent.change(screen.getByLabelText("правило когда тогда"), {
      target: { value: "когда я открою Chrome, тогда включи музыку" },
    });
    fireEvent.click(screen.getByRole("button", { name: "добавить правило" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/правило: откроется chrome — включи музыку/));
    expect(screen.getByText(/включено — включи музыку/)).toBeTruthy();
  });

  it("опасное действие помечено без обещания подключённого подтверждения", async () => {
    render(<Schedule />);
    await screen.findByText(/правил нет/);

    fireEvent.change(screen.getByLabelText("правило когда тогда"), {
      target: { value: "когда 18:00, тогда удали Temp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "добавить правило" }));

    // Подпись есть и в подтверждении, и в строке правила — ищем строку списка.
    await waitFor(() => expect(screen.getByText(/включено — удали Temp \(отмечено как опасное\)/)).toBeTruthy());
    expect(rules[0]!.risky).toBe(true);
  });

  it("выключение не удаляет правило: оно остаётся отложенным", async () => {
    rules = [{ id: "app:откроется chrome:включи музыку", kind: "app", when: "откроется chrome", then: "включи музыку", risky: false, on: true, fired: 0 }];
    render(<Schedule />);
    await screen.findByText(/включено — включи музыку/);

    fireEvent.click(screen.getByRole("button", { name: "выключить" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/выключено: правило осталось/));
    expect(rules).toHaveLength(1);
    expect(rules[0]!.on).toBe(false);
  });

  it("непонятная фраза — вопрос, а не правило", async () => {
    render(<Schedule />);
    await screen.findByText(/правил нет/);

    fireEvent.change(screen.getByLabelText("правило когда тогда"), { target: { value: "включи музыку" } });
    fireEvent.click(screen.getByRole("button", { name: "добавить правило" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/скажите «когда …, тогда …»/));
    expect(rules).toHaveLength(0);
  });
});

describe("ночью мир не меняется", () => {
  it("ночное расписание предупреждается до сохранения и говорит, что будет при отказе", async () => {
    render(<Schedule />);
    await screen.findByText(/расписаний нет/);

    fireEvent.change(screen.getByLabelText("расписание фразой"), {
      target: { value: "каждый день в 3 — почисти загрузки" },
    });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));

    // Не «нельзя»: сказано, что ночью дела, меняющие мир, без подтверждения не
    // запускаются, — это предупреждение, а решение за человеком.
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/вы, скорее всего, спите.*без подтверждения/),
    );
  });

  it("в строке ночного расписания видно, что оно подождёт до утра", async () => {
    rows = [
      { id: "daily:180:уборка", what: "почисти загрузки", cadence: "daily", minute: 180, paused: false, policy: "ask", when: "каждый день в 03:00" },
    ];
    render(<Schedule />);

    expect(await screen.findByText(/ночью мир не меняется: утром спросим/)).toBeTruthy();
  });

  it("что разрешено ночью — списком с причиной у каждого", async () => {
    rows = [
      { id: "daily:180:отчёт", what: "отчёт о диске", cadence: "daily", minute: 180, paused: false, policy: "ask", when: "каждый день в 03:00" },
    ];
    render(<Schedule />);
    await screen.findByText(/всего 1, на паузе 0/);

    fireEvent.click(screen.getByText(/что разрешено ночью/));

    // У каждого разрешения названа причина, а не просто «разрешено».
    expect(screen.getByText(/проверить место на диске — только читает/)).toBeTruthy();
  });
});

describe("какие «когда» проверяемы", () => {
  it("границы триггера видны в строке правила до срабатывания", async () => {
    rules = [
      { id: "time:в 18:00:почисти Temp", kind: "time", when: "в 18:00", then: "почисти Temp", risky: false, on: true, fired: 0 },
    ];
    render(<Schedule />);

    // «Если компьютер спал — спросим»: это не оправдание после, а обещание до.
    expect(await screen.findByText(/если компьютер спал в это время/)).toBeTruthy();
  });

  it("примеры событий названы неподключёнными и показывают ограничения", async () => {
    render(<Schedule />);
    await screen.findByText(/правил нет/);

    fireEvent.click(screen.getByText(/примеры событий \(пока не отслеживаются\)/));

    expect(screen.getByText(/когда в «Загрузках» появляется файл — пример ограничений: файл может появиться недокачанным/)).toBeTruthy();
    expect(screen.getByText(/когда вы входите в систему — пример ограничений: после входа уходит несколько секунд/)).toBeTruthy();
  });
});

describe("расписание переживает перезапуск и сон", () => {
  it("сказано, где живёт расписание: память процесса его теряла", async () => {
    rows = [
      { id: "daily:540:отчёт", what: "отчёт о диске", cadence: "daily", minute: 540, paused: false, policy: "ask", when: "каждый день в 09:00" },
    ];
    render(<Schedule />);

    // Не «сохраняется», а чем именно: файл переживает выключение компьютера.
    expect(await screen.findByText(/расписание в файле: переживёт перезапуск/)).toBeTruthy();
    // И что с пропущенным при сне — вопрос один, а не очередь.
    expect(screen.getByText(/пропущенное спросим один раз, а не очередью/)).toBeTruthy();
  });
});

describe("условие «только если…» словами (шаг 87)", () => {
  beforeEach(() => {
    // Поле условия — часть настоящего экрана: в браузере расписаний нет, и
    // проверять там нечем. Это та же настройка, что у остальных тестов файла.
    tauri.mockReturnValue(true);
  });

  it("непонятое условие называется, а не проглатывается", async () => {
    // Здесь проверяется разбор, а не сохранение или исполнение условия.
    render(<Schedule />);
    // Поле условия появляется после загрузки списка — ждём его, а не «сразу».
    const field = await screen.findByLabelText("условие: только если");
    fireEvent.change(field, { target: { value: "на улице дождь" } });
    const note = screen.getByText(/не понял условие «на улице дождь»/);
    // Три примера того, что понимаем: иначе «не понял» — тупик.
    expect(note.textContent).toContain("места меньше 10 %");
    expect(note.textContent).toContain("сегодня ещё не было");
  });

  it("понятое условие названо словами правила и проверено", async () => {
    render(<Schedule />);
    const field = await screen.findByLabelText("условие: только если");
    fireEvent.change(field, { target: { value: "места меньше 10%" } });
    const note = screen.getByText(/только если места меньше 10 %/);
    // Что было бы сейчас — словами, а не «ок»: без чисел честно «нечем».
    expect(note.textContent).toMatch(/проверить нечем|сейчас сработало бы|сейчас не сработало бы/);
  });

  /** D-040, шаг 155: условие не хранится, поэтому без него нельзя молча сохранить. */
  it("не сохраняет расписание, если условие не может быть сохранено", async () => {
    render(<Schedule />);
    await screen.findByText(/расписаний нет: скажите/);
    fireEvent.change(screen.getByLabelText("расписание фразой"), {
      target: { value: "каждый день в 9 — отчёт о диске" },
    });
    fireEvent.change(screen.getByLabelText("условие: только если"), {
      target: { value: "места меньше 10%" },
    });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));
    expect(await screen.findByText(/Условие пока не сохраняется: расписание не добавлено/)).toBeTruthy();
    expect(scheduleAdd).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("условие: только если"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "добавить" }));
    await screen.findByText(/добавлено: каждый день в 09:00/);
  });

  it("пустое условие — не показываем ничего, а не «не понял»", async () => {
    render(<Schedule />);
    const field = await screen.findByLabelText("условие: только если");
    fireEvent.change(field, { target: { value: "" } });
    expect(screen.queryByText(/не понял условие/)).toBeNull();
  });
});

describe("шаг 122: ночью тише, и «не беспокоить» уважается", () => {
  it("громкость названа числом и с путём назад", () => {
    render(<Schedule />);
    expect(
      screen.getByText(/в 22:00–7:00 — тише \(60% от обычной\): сейчас тихие часы\. Скажите «громче» — будет как обычно; днём — громкость обычная/),
    ).toBeTruthy();
    // И сказано, сколько ждать до нормальной громкости.
    expect(screen.getByText("когда станет громче: после 7:00")).toBeTruthy();
  });

  it("«не беспокоить» умолкает, но не останавливает дело — это разные вещи", () => {
    render(<Schedule />);
    expect(
      screen.getByText(/не беспокоить, вопрос: вопрос не показываю, но он в трее: дело стоит и ждёт вашего ответа/),
    ).toBeTruthy();
    // Расписание сработает даже в DND — но уведомление покажется, и сказано почему.
    expect(
      screen.getByText(/не беспокоить, расписание: расписание сработает, но уведомление покажу/),
    ).toBeTruthy();
  });
});
