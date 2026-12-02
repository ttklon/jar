// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import actionsJson from "../../data/actions.json";
import { fireEvent } from "@testing-library/dom";
import { Welcome } from "./Welcome";
import * as ipc from "../ipc";

/**
 * Первый экран — единственное место, где человек узнаёт правила игры. Поэтому тест
 * проверяет не вёрстку, а три вещи: правила названы, «начать» ничего не выполняет на
 * машине, и оговорка про браузер стоит на экране, а не в документации.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("экран знакомства", () => {
  it("называет три правила, а не обещания", () => {
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);

    expect(screen.getByText("Чтение и данные")).toBeTruthy();
    expect(screen.getByText("Изменения и подтверждение")).toBeTruthy();
    expect(screen.getByText("Ограничения")).toBeTruthy();
    // Обещаний «всё умеет» на первом экране быть не должно.
    expect(screen.queryByText(/всё умеет/i)).toBeNull();
  });

  it("примеры запросов доступны до настройки, переход работает", () => {
    const onStart = vi.fn();
    render(<Welcome source="ядро" onStart={onStart} onOpen={() => {}} />);

    expect(screen.getByText("Примеры запросов:")).toBeTruthy();
    expect(screen.getByText("«что умею»")).toBeTruthy();
    // Главное действие — «К разговору», и оно выше карточки готовности: первый
    // ответ не должен ждать настройки (шаги 21/28).
    // Главное действие стоит раньше карточки готовности: карточка — про то, чего
    // не хватает, а разговор начинается без неё.
    const start = screen.getByRole("button", { name: "К разговору" });
    const sideLinks = screen.getByText("если нужно сначала посмотреть:");
    expect(
      start.compareDocumentPosition(sideLinks) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(start);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("«начать» закрывает знакомство, а не выполняет дело", () => {
    const onStart = vi.fn();
    const onOpen = vi.fn();
    render(<Welcome source="ядро" onStart={onStart} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole("button", { name: "К разговору" }));

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("переходы вбок работают и ведут каждый в своё", () => {
    const onOpen = vi.fn();
    render(<Welcome source="ядро" onStart={() => {}} onOpen={onOpen} />);

    fireEvent.click(screen.getByRole("button", { name: "Что умею" }));
    fireEvent.click(screen.getByRole("button", { name: "История" }));
    fireEvent.click(screen.getByRole("button", { name: "Экран моделей" }));

    expect(onOpen.mock.calls).toEqual([["catalog"], ["journal"], ["models"]]);
  });

  it("путь в разговор один, а не три (шаги 21/29)", () => {
    // Пять кнопок, из которых три делают одно и то же, — это выбор, которого
    // человек не просил. На первом экране должно быть одно главное действие.
    const onStart = vi.fn();
    render(<Welcome source="ядро" onStart={onStart} onOpen={() => {}} />);

    const buttons = screen.getAllByRole("button");
    const starts = buttons.filter((button) =>
      /К разговору|Спросить словами|Сказать первое дело/.test(button.textContent ?? ""),
    );

    // Осталось ровно одно действие, ведущее в разговор, — и это главная кнопка.
    expect(starts).toHaveLength(1);
    expect(starts[0]?.textContent).toBe("К разговору");

    fireEvent.click(starts[0] as HTMLElement);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("говорит, откуда данные и что в браузере ничего не выполняется", () => {
    render(<Welcome source="браузер" onStart={() => {}} onOpen={() => {}} />);

    expect(screen.getByText(/Данные: браузер/)).toBeTruthy();
    expect(screen.getByText(/в браузере ничего не выполняется/i)).toBeTruthy();
  });


  it("спрашивает имя один раз и сразу показывает, что запомнил (шаг 37)", () => {
    localStorage.clear();
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);

    // Один вопрос — и он про человека, а не про настройку.
    const field = screen.getByLabelText("как тебя называть?") as HTMLInputElement;
    expect(field.value).toBe("");
    // Отказ назван, а не спрятан (шаг 38).
    expect(screen.getByText("можно не отвечать")).toBeTruthy();

    fireEvent.change(field, { target: { value: "Аня" } });

    // Запомнилось сразу, а не по кнопке: человек может уйти с экрана.
    expect(localStorage.getItem("zshelper.person.name")).toBe("Аня");
    expect(screen.getByText("запомнил: Аня")).toBeTruthy();
  });


  // D-080, шаг 179: отказ записи не должен выглядеть как подтверждённое имя.
  it("сохраняет введённый текст при отказе и позволяет повторить без изменения поля", () => {
    localStorage.clear();
    const original = Storage.prototype.setItem;
    const set = vi.spyOn(Storage.prototype, "setItem");
    set.mockImplementation(function (this: Storage, key, value) {
      if (key === "zshelper.person.name") throw new Error("хранилище переполнено");
      return original.call(this, key, value);
    });
    try {
      const view = render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      const field = screen.getByLabelText("как тебя называть?") as HTMLInputElement;
      fireEvent.change(field, { target: { value: "Аня" } });
      expect(field.value).toBe("Аня");
      expect(screen.queryByText("запомнил: Аня")).toBeNull();
      expect(screen.getByText(/Не удалось подтвердить сохранение имени/)).toBeTruthy();
      expect(localStorage.getItem("zshelper.person.name")).toBeNull();
      set.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(screen.getByText("запомнил: Аня")).toBeTruthy();
      expect(localStorage.getItem("zshelper.person.name")).toBe("Аня");
      view.unmount();
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect((screen.getByLabelText("как тебя называть?") as HTMLInputElement).value).toBe("Аня");
      expect(screen.getByText("запомнил: Аня")).toBeTruthy();
    } finally { set.mockRestore(); }
  });

  // D-080: после отказа и закрытия экрана черновик не становится сохранённым именем.
  it("после отказа и повторного открытия читает прежнее имя из хранилища", () => {
    localStorage.clear();
    localStorage.setItem("zshelper.person.name", "Старое");
    const original = Storage.prototype.setItem;
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === "zshelper.person.name") throw new Error("нет места");
      return original.call(this, key, value);
    });
    try {
      const view = render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "Новое" } });
      expect(screen.queryByText("запомнил: Новое")).toBeNull();
      expect(screen.getByText(/Не удалось подтвердить сохранение имени/)).toBeTruthy();
      view.unmount();
      set.mockRestore();
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect((screen.getByLabelText("как тебя называть?") as HTMLInputElement).value).toBe("Старое");
      expect(screen.getByText("запомнил: Старое")).toBeTruthy();
    } finally { set.mockRestore(); }
  });

  // D-080: доступ к самому localStorage может бросать ещё до записи.
  it("при недоступном хранилище предупреждает и повторяет попытку после восстановления", () => {
    localStorage.clear();
    const view = render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    const getter = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => { throw new Error("нет доступа"); });
    try {
      fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "Ира" } });
      expect(screen.getByText(/Не удалось подтвердить сохранение имени/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(screen.queryByText("запомнил: Ира")).toBeNull();
      getter.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(screen.getByText("запомнил: Ира")).toBeTruthy();
      view.unmount();
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect((screen.getByLabelText("как тебя называть?") as HTMLInputElement).value).toBe("Ира");
    } finally { getter.mockRestore(); }
  });

  // D-080: запись имени и отметки — не транзакция; вторая операция может отказать.
  it("называет возможную частичную запись и повторяет обе операции", () => {
    localStorage.clear();
    localStorage.setItem("zshelper.person.name", "Старое");
    const original = Storage.prototype.setItem;
    const set = vi.spyOn(Storage.prototype, "setItem");
    set.mockImplementation(function (this: Storage, key, value) {
      if (key === "zshelper.person.asked") throw new Error("нет доступа");
      return original.call(this, key, value);
    });
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "Новое" } });
      expect(localStorage.getItem("zshelper.person.name")).toBe("Новое");
      expect(localStorage.getItem("zshelper.person.asked")).toBeNull();
      expect(screen.queryByText("запомнил: Новое")).toBeNull();
      expect(screen.getByText(/часть изменений могли остаться/)).toBeTruthy();
      set.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(localStorage.getItem("zshelper.person.asked")).toBe("1");
      expect(screen.getByText("запомнил: Новое")).toBeTruthy();
    } finally { set.mockRestore(); }
  });

  // D-080: отказ при удалении имени не должен показывать обычное «можно не отвечать».
  it("предупреждает об ошибке удаления и не блокирует переход к разговору", () => {
    localStorage.clear();
    localStorage.setItem("zshelper.person.name", "Аня");
    const original = Storage.prototype.removeItem;
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    remove.mockImplementation(function (this: Storage, key) {
      if (key === "zshelper.person.name") throw new Error("нет доступа");
      return original.call(this, key);
    });
    try {
      const onStart = vi.fn();
      render(<Welcome source="ядро" onStart={onStart} onOpen={() => {}} />);
      fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "" } });
      expect(localStorage.getItem("zshelper.person.name")).toBe("Аня");
      expect(screen.queryByText("можно не отвечать")).toBeNull();
      expect(screen.getByText(/Предыдущее имя или часть изменений могли остаться/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "К разговору" }));
      expect(onStart).toHaveBeenCalledTimes(1);
      remove.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(localStorage.getItem("zshelper.person.name")).toBeNull();
      expect(screen.getByText("можно не отвечать")).toBeTruthy();
    } finally { remove.mockRestore(); }
  });


  // D-072: UA браузера не является диагностикой Windows или WebView2.
  it("не выдаёт браузерный userAgent за проверку совместимости", () => {
    const ua = vi.spyOn(globalThis.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/91.0.4472.164 Edg/91.0.864.71",
    );
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect(screen.getByText(/этот экран не проверяет совместимость Windows/i)).toBeTruthy();
      expect(screen.queryByText(/Устарел WebView2|Система подходит/)).toBeNull();
      expect(screen.queryByText("Что умею лучше")).toBeNull();
      expect(screen.queryByText(/пересмотрим 2027-03-01/i)).toBeNull();
    } finally { ua.mockRestore(); }
  });

  // D-081: отсутствие отметки и ошибка чтения — разные состояния.
  it("называет считанные и отсутствующие отметки без утверждения о пройденном пути", () => {
    localStorage.clear();
    localStorage.setItem("zshelper.welcome.seen", "1");
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    expect(screen.getByText("Отметки первого запуска: найдено 1 из 3.")).toBeTruthy();
    expect(screen.getByText("Не найдены: отметка объяснения про микрофон, отметка ответа про имя.")).toBeTruthy();
    expect(screen.getByText(/Это снимок отметок, не подтверждение действий/)).toBeTruthy();
    expect(screen.queryByText(/Первый запуск пройден/)).toBeNull();
  });

  // D-082: снимок обновляется после сохранения и по запросу, не подтверждает действия.
  it("обновляет отметки после ответа и вручную при внешнем изменении", () => {
    localStorage.clear();
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    expect(screen.getByText("Отметки первого запуска: найдено 0 из 3.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "Аня" } });
    expect(screen.getByText("Отметки первого запуска: найдено 1 из 3.")).toBeTruthy();
    expect(screen.getByText("Не найдены: отметка знакомства, отметка объяснения про микрофон.")).toBeTruthy();
    localStorage.setItem("zshelper.welcome.seen", "1");
    localStorage.setItem("zshelper.mic.explained", "1");
    fireEvent.click(screen.getByRole("button", { name: "Обновить отметки" }));
    expect(screen.getByText("Отметки первого запуска: найдено 3 из 3.")).toBeTruthy();
    expect(screen.queryByText(/Первый запуск пройден|Не найдены:|Не удалось проверить:/)).toBeNull();
  });

  // D-081: выборочный отказ чтения и неверное значение не становятся отсутствующими.
  it("показывает отдельно ошибку чтения, неверную отметку и отсутствие", () => {
    localStorage.clear();
    localStorage.setItem("zshelper.person.asked", "0");
    const original = Storage.prototype.getItem;
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === "zshelper.mic.explained") throw new Error("нет доступа к ключу");
      return original.call(this, key);
    });
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect(screen.getByText("Отметки первого запуска: найдено 0 из 3.")).toBeTruthy();
      expect(screen.getByText("Не найдены: отметка знакомства.")).toBeTruthy();
      expect(screen.getByText("Не удалось проверить: отметка объяснения про микрофон, отметка ответа про имя.")).toBeTruthy();
      get.mockRestore();
      localStorage.setItem("zshelper.mic.explained", "1");
      fireEvent.click(screen.getByRole("button", { name: "Обновить отметки" }));
      expect(screen.getByText("Отметки первого запуска: найдено 1 из 3.")).toBeTruthy();
      expect(screen.getByText("Не удалось проверить: отметка ответа про имя.")).toBeTruthy();
    } finally { get.mockRestore(); }
  });

  // D-081: отказ доступа ко всему хранилищу не означает отсутствие отметок.
  it("называет все отметки непроверенными при недоступном хранилище и позволяет повторить", () => {
    localStorage.clear();
    const getter = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => { throw new Error("нет доступа"); });
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      expect(screen.getByText("Отметки первого запуска: найдено 0 из 3.")).toBeTruthy();
      expect(screen.getByText("Не удалось проверить: отметка знакомства, отметка объяснения про микрофон, отметка ответа про имя.")).toBeTruthy();
      expect(screen.queryByText(/Не найдены:/)).toBeNull();
      getter.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Обновить отметки" }));
      expect(screen.getByText("Не найдены: отметка знакомства, отметка объяснения про микрофон, отметка ответа про имя.")).toBeTruthy();
      expect(screen.queryByText(/Не удалось проверить:/)).toBeNull();
    } finally { getter.mockRestore(); }
  });

  // D-082: частичный отказ записи не превращает старый снимок в утверждение о результате.
  it("повторно читает отметки даже после ошибки сохранения", () => {
    localStorage.clear();
    const original = Storage.prototype.setItem;
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === "zshelper.person.asked") throw new Error("нет места");
      return original.call(this, key, value);
    });
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      fireEvent.change(screen.getByLabelText("как тебя называть?"), { target: { value: "Аня" } });
      expect(screen.getByText(/Не удалось подтвердить сохранение имени/)).toBeTruthy();
      expect(screen.getByText("Отметки первого запуска: найдено 0 из 3.")).toBeTruthy();
      set.mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Повторить сохранение имени" }));
      expect(screen.getByText("Отметки первого запуска: найдено 1 из 3.")).toBeTruthy();
    } finally { set.mockRestore(); }
  });


  it("три примера фраз на первом экране, и каждый находится в реестре (шаг 31)", async () => {
    localStorage.clear();
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);

    // Один пример читается как «только это и можно сказать».
    const examples = ["что умею", "где мои загрузки", "найди большие файлы"];
    for (const example of examples) {
      expect(screen.getByText(`«${example}»`)).toBeTruthy();
    }

    // Пример, который ничего не находит, — обещание впустую. Проверяем по
    // настоящему реестру: каждое слово примера должно в нём встречаться.
    const haystack = JSON.stringify(actionsJson).toLowerCase();
    for (const word of ["загрузк", "большие файлы"]) {
      expect(haystack).toContain(word);
    }
  });
});

describe("примеры и ограничения", () => {
  // D-071: совпадение в планировщике не доказывает правильное выполнение.
  it("называет примеры ориентирами, а не гарантированными результатами", () => {
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    expect(screen.getByText(/не проверка выполнения/i)).toBeTruthy();
    expect(screen.getByText(/разбор может ошибиться или отказаться/i)).toBeTruthy();
    expect(screen.queryByText(/двадцать фраз, которые точно работают/i)).toBeNull();
    expect(screen.queryByText(/файлы разложены или удалены в корзину/i)).toBeNull();
  });

  it("не обращается к планировщику ради ложной проверки примеров", async () => {
    const plan = vi.spyOn(ipc, "planFor");
    try {
      render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
      await Promise.resolve();
      expect(plan).not.toHaveBeenCalled();
    } finally { plan.mockRestore(); }
  });

  // D-070: список ограничений не объявляет хранение секретов и сеть невозможными.
  it("называет ограничения и осторожность с секретами", () => {
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    expect(screen.getByText(/не вводите пароли и другие секреты/i)).toBeTruthy();
    expect(screen.getByText(/системная речь и настроенные внешние сервисы могут использовать сеть/i)).toBeTruthy();
    expect(screen.queryByText(/не хранит и не меняет пароли/i)).toBeNull();
  });
});
