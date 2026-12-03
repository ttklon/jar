// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { repair, selfCheck } from "../ipc";
import type { SelfCheckVerdict } from "../ipc";
import { SelfCheckCard } from "./SelfCheck";

/**
 * Карточка «Проверка себя». Проверяется не вёрстка, а три обещания: проверки идут по кнопке,
 * провал виден с причиной, а в браузере честно сказано, что проверять нечего.
 */

vi.mock("../ipc", () => ({
  selfCheck: vi.fn(),
  // Неполный мок роняет чужие тесты: карточка теперь знает и `repair`.
  repair: vi.fn(),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(() => {
  cleanup();
  vi.mocked(selfCheck).mockReset();
  vi.mocked(repair).mockReset();
});

function verdict(patch: Partial<SelfCheckVerdict> = {}): SelfCheckVerdict {
  return {
    name: "Подтверждение одноразовое",
    promise: "одно подтверждение — одно действие",
    passed: true,
    detail: "первое сработало, второе отклонено",
    ms: 3,
    risk: "несогласованное действие выполнится дважды",
    ...patch,
  };
}

describe("карточка «Проверка себя»", () => {
  it("не запускает проверки сама: сначала кнопка", () => {
    render(<SelfCheckCard />);

    expect(selfCheck).not.toHaveBeenCalled();
    expect(screen.getByText(/по кнопке, а не сами/)).toBeTruthy();
  });

  it("по кнопке показывает итоги и считает прошедшие", async () => {
    vi.mocked(selfCheck).mockResolvedValue([verdict(), verdict({ name: "«Стоп» останавливает" })]);

    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: "Прогнать проверки" }));

    await waitFor(() => expect(screen.getByText("проверок прошло: 2 из 2")).toBeTruthy());
    expect(screen.getByText("Подтверждение одноразовое")).toBeTruthy();
    // Два одинаковых обещания в списке — значит ищем все, а не первое.
    expect(screen.getAllByText(/одно подтверждение — одно действие/)).toHaveLength(2);
    expect(screen.getAllByText("✓")).toHaveLength(2);
  });

  it("провал остаётся в списке с причиной, а не прячется", async () => {
    vi.mocked(selfCheck).mockResolvedValue([
      verdict(),
      verdict({
        name: "«Стоп» останавливает",
        passed: false,
        detail: "отмена не сработала за 8.2 с",
      }),
    ]);

    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: "Прогнать проверки" }));

    await waitFor(() =>
      expect(screen.getByText(/проверок прошло: 1 из 2/)).toBeTruthy(),
    );
    expect(screen.getByText("не подтвердилось")).toBeTruthy();
    expect(screen.getByText("отмена не сработала за 8.2 с")).toBeTruthy();
    expect(screen.getByText("✗")).toBeTruthy();
  });

  it("в браузере говорит, что проверять нечего", async () => {
    vi.mocked(selfCheck).mockResolvedValue([]);

    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: "Прогнать проверки" }));

    await waitFor(() =>
      expect(screen.getByText(/в браузере проверять нечего/)).toBeTruthy(),
    );
  });

  it("ошибку запуска называет, а не показывает пустой список", async () => {
    vi.mocked(selfCheck).mockRejectedValue(new Error("ядро не ответило"));

    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: "Прогнать проверки" }));

    await waitFor(() =>
      expect(screen.getByText(/проверки не запустились: ядро не ответило/)).toBeTruthy(),
    );
  });

  // D-102, шаг 192: проверка не предлагает пересоздать открытую базу.
  it("при отказе памяти предупреждает и не предлагает замену базы", async () => {
    vi.mocked(selfCheck).mockResolvedValue([verdict({ name: "память", passed: false, detail: "база повреждена" })]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));
    await screen.findByText(/база повреждена/);
    expect(screen.getByText(/временно отключены/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Пересоздать базу памяти" })).toBeNull();
    expect(repair).not.toHaveBeenCalled();
  });

  it("у того, что кнопкой не чинится, кнопки нет — но причина сказана", async () => {
    // Кнопка без действия хуже её отсутствия.
    vi.mocked(selfCheck).mockResolvedValue([verdict({ name: "версия", passed: false })]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    await screen.findByText(/Версия не чинится/);
    // Единственная кнопка на карточке — «Прогнать проверки».
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("ремонт называет, что именно изменилось", async () => {
    // «ok» после ремонта — это не ответ: человеку нужно знать, что стало
    // иначе. Здесь — путь копии базы. С шагом 357 это строка «Сделали» в
    // отчёте: отдельного «Готово» рядом с ней больше нет, потому что это
    // было бы одно и то же дважды.
    vi.mocked(selfCheck)
      .mockResolvedValueOnce([verdict({ name: "папка данных", passed: false })])
      .mockResolvedValueOnce([verdict({ name: "папка данных", passed: true })]);
    vi.mocked(repair).mockResolvedValue("C:/Data/backups/memory-2026.db");
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    const button = await screen.findByRole("button", { name: "Сбросить кеш" });
    fireEvent.click(button);

    const done = await screen.findByText(/Сделали: C:\/Data\/backups\/memory-2026\.db/);
    expect(done.textContent).toContain("C:/Data/backups/memory-2026.db");
    expect(repair).toHaveBeenCalledWith("reset-data");
  });

  it("переустановка движка чинится кнопкой, а не отправкой на другой экран", async () => {
    // Шаг 354. Раньше «Переустановить движок» отвечало «это делает экран
    // Модели» — то есть совет был, а кнопка отправляла искать другой экран.
    // Два прогона: до ремонта (провал) и после — отчёт о ремонте (шаг 357)
    // спрашивает проверку заново, а не верит ремонту на слово.
    vi.mocked(selfCheck)
      .mockResolvedValueOnce([verdict({ name: "движок", passed: false, detail: "движок не отвечает" })])
      .mockResolvedValueOnce([verdict({ name: "движок", passed: true })]);
    vi.mocked(repair).mockResolvedValue("движок llama.cpp: переустановлен; модели и память не тронуты");
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    const button = await screen.findByRole("button", { name: "Переустановить движок" });
    fireEvent.click(button);

    const done = await screen.findByText(/движок llama\.cpp: переустановлен/);
    // Отчёт называет модели: иначе человек не знает, уцелело ли главное.
    expect(done.textContent).toContain("модели и память не тронуты");
    expect(repair).toHaveBeenCalledWith("reinstall-engine");
  });

  it("после ремонта видно, что было сломано и что стало", async () => {
    // Шаг 357. «Готово» отвечает на «что сделали», но не на «помогло ли».
    // Было: база повреждена. Стало — измерено повторным прогоном.
    vi.mocked(selfCheck)
      .mockResolvedValueOnce([
        verdict({ name: "папка данных", passed: false, detail: "база повреждена" }),
      ])
      .mockResolvedValueOnce([
        verdict({ name: "папка данных", passed: true, detail: "база читается" }),
      ]);
    vi.mocked(repair).mockResolvedValue("база памяти пересоздана; старая сохранена: memory-2026.db");
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    fireEvent.click(await screen.findByRole("button", { name: "Сбросить кеш" }));

    await screen.findByText("Что было и что стало");
    expect(screen.getByText(/Было: база повреждена/)).toBeTruthy();
    expect(screen.getByText(/Сделали: база памяти пересоздана/)).toBeTruthy();
    // «Стало» — из повторного прогона, и он действительно был вторым.
    expect(screen.getByText(/Стало: проверок прошло 1 из 1/)).toBeTruthy();
    expect(vi.mocked(selfCheck)).toHaveBeenCalledTimes(2);
    // Всё прошло — «осталось сломанным» не показывается.
    expect(screen.queryByText(/Что-то осталось сломанным/)).toBeNull();
  });

  it("если после ремонта проверка всё ещё падает, это сказано", async () => {
    // Ремонт может не помочь. Отчёт не имеет права закончиться на «Готово».
    vi.mocked(selfCheck)
      .mockResolvedValueOnce([verdict({ name: "папка данных", passed: false, detail: "база повреждена" })])
      .mockResolvedValueOnce([verdict({ name: "папка данных", passed: false, detail: "база всё ещё повреждена" })]);
    vi.mocked(repair).mockResolvedValue("пересоздана");
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Сбросить кеш" }));

    await screen.findByText(/Стало: проверок прошло 0 из 1/);
    expect(screen.getByText(/Что-то осталось сломанным/)).toBeTruthy();
  });

  it("диктор слышит статус проверки словами, а не «галочку»", async () => {
    // Шаг 359. «✓»/«✗» диктор читает как «галочка» или пропускает вовсе, а
    // «3 мс» в списке — цифры без пользы. Статус должен быть словами.
    vi.mocked(selfCheck).mockResolvedValue([
      verdict({ name: "Память", passed: true }),
      verdict({ name: "Реестр", passed: false, detail: "ключ потерян" }),
    ]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    await screen.findByText("Реестр");
    expect(screen.getAllByText("проверка пройдена").length).toBe(1);
    expect(screen.getAllByText("проверка не пройдена").length).toBe(1);
    // Значки и миллисекунды спрятаны от диктора, а не только отглажены стилем.
    const check = screen.getByText("✓");
    expect(check.getAttribute("aria-hidden")).toBe("true");
    for (const ms of screen.getAllByText(/3 мс/)) {
      expect(ms.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("список проверок назван словами: сколько прошло", async () => {
    vi.mocked(selfCheck).mockResolvedValue([
      verdict({ name: "Память", passed: true }),
      verdict({ name: "Реестр", passed: false }),
    ]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    const list = await screen.findByRole("list");
    expect(list.getAttribute("aria-label")).toMatch(/1 из 2/);
  });

  it("кнопка ремонта говорит диктору, к какой проверке относится", async () => {
    // Без этого при пяти провалах диктор читает пять кнопок подряд и не
    // говорит, какая из них к чему.
    vi.mocked(selfCheck).mockResolvedValue([
      verdict({ name: "папка данных", passed: false, detail: "база повреждена" }),
    ]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    const button = await screen.findByRole("button", { name: "Сбросить кеш" });
    const described = button.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    expect(document.getElementById(described!)?.textContent).toContain("Что можно сделать");
  });

  it("пустой ответ ремонта не выдаётся за успех", async () => {
    // Браузерная сборка: ядра нет. «Готово:» с пустотой читалось бы как
    // «починилось неизвестно что».
    vi.mocked(selfCheck).mockResolvedValue([verdict({ name: "папка данных", passed: false })]);
    vi.mocked(repair).mockResolvedValue("");
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    fireEvent.click(await screen.findByRole("button", { name: "Сбросить кеш" }));
    expect(await screen.findByText(/в браузере чинить нечего/)).toBeTruthy();
  });

  it("ошибку ремонта объявляет, а не молчит", async () => {
    vi.mocked(selfCheck).mockResolvedValue([verdict({ name: "папка данных", passed: false })]);
    vi.mocked(repair).mockRejectedValue(new Error("база занята"));
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    fireEvent.click(await screen.findByRole("button", { name: "Сбросить кеш" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("база занята");
  });

  it("прошедшая проверка не предлагает ничего чинить", async () => {
    // Совет у зелёной галочки — шум: лечить то, что здорово.
    vi.mocked(selfCheck).mockResolvedValue([verdict({ passed: true })]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    await screen.findByText(/проверок прошло: 1 из 1/);
    expect(screen.queryByText(/Что можно сделать/)).toBeNull();
    await waitFor(() => expect(screen.getAllByRole("button")).toHaveLength(1));
  });

  it("у провала названо, чем это грозит, а у прошедшей проверки — нет", async () => {
    // Шаг 353. Человек решает, чинить сейчас или потом, — для этого нужна
    // цена отказа. У зелёной проверки «чем грозит» звучало бы как угроза на
    // ровном месте.
    vi.mocked(selfCheck).mockResolvedValue([
      verdict({ name: "память", passed: false, risk: "журнал останется на временной базе" }),
      verdict({ name: "версия", passed: true, risk: "версия не чинится" }),
    ]);
    render(<SelfCheckCard />);
    fireEvent.click(screen.getByRole("button", { name: /Прогнать проверки/ }));

    expect(await screen.findByText(/Если не пройдёт: журнал останется на временной базе/)).toBeTruthy();
    // У прошедшей — нет, хотя риск в данных есть.
    expect(screen.queryByText(/Если не пройдёт: версия не чинится/)).toBeNull();
  });
});
