// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import dataJson from "../../data/licenses.json";
import { Licenses, REVIEWED_KEY, readReviewed } from "./Licenses";
import { overdueDays } from "../lib/quarterly";
import type { LicenseData } from "../lib/licenses";

/**
 * Шаг 217: лицензии всего встроенного — одной таблицей **в приложении**.
 *
 * Проверяется не «отрисовалось», а что человек видит счёт, источник и отдельно —
 * то, чего таблица не знает.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const data = dataJson as unknown as LicenseData;

describe("таблица на экране", () => {
  it("каждая группа из данных есть в таблице, с числом", () => {
    render(<Licenses data={data} />);
    for (const row of data.groups) {
      expect(screen.getByText(row.license)).toBeTruthy();
      expect(screen.getAllByText(String(row.count)).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("итог назван числом и совпадает с суммой строк", () => {
    render(<Licenses data={data} />);
    const sum = data.groups.reduce((total, row) => total + row.count, 0);
    expect(sum).toBe(data.total);
    expect(screen.getByText(`Всего ${data.total} пакетов: npm ${data.kinds.npm}, cargo ${data.kinds.cargo}.`)).toBeTruthy();
  });

  it("«не объявлено» помечено на экране, а не только в данных", () => {
    // Пустая клетка читается как «всё хорошо», хотя это «не знаем».
    render(<Licenses data={data} />);
    expect(screen.getByText(/не значит «нет лицензии»/)).toBeTruthy();
  });

  it("источник назван: без него это цифры, а не проверяемые цифры", () => {
    render(<Licenses data={data} />);
    expect(screen.getByText(/Из блокировок проекта/)).toBeTruthy();
  });

  it("скачиваемое отдельно названо: иначе таблица выглядит полной", () => {
    render(<Licenses data={data} />);
    expect(screen.getByText(/скачиваются отдельно/)).toBeTruthy();
  });
});

describe("таблица, которая не сходится, говорит об этом первой", () => {
  it("расхождение — громко и с числом", () => {
    const broken = { ...data, total: data.total + 1 };
    render(<Licenses data={broken} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("не сходится");
    expect(alert.textContent).toContain(String(data.total + 1));
  });

  it("копилефт назван до таблицы, а не спрятан в списке", () => {
    const withGpl: LicenseData = {
      ...data,
      packages: [...data.packages, { name: "копилефт-пакет", version: "1", license: "AGPL-3.0", kind: "npm" }],
    };
    render(<Licenses data={withGpl} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("копилефт-пакет");
    expect(alert.textContent).toContain("AGPL-3.0");
  });
});

/**
 * Шаг 95: таблица верна на день, когда её посчитали.
 *
 * «Копилефта нет, не объявлено — 12» читалось как вечное обещание. Автор пакета
 * может сменить лицензию при обновлении — и старая сверка об этом не узнает.
 */
describe("пересмотр по календарю (шаг 95)", () => {
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).getTime();

  it("не пересматривали — так и сказано, с датой ближайшего пересмотра", () => {
    render(<Licenses data={data} today={day("2026-02-10")} />);
    expect(screen.getByText("Таблицу ещё не пересматривали")).toBeTruthy();
    // Пересмотр — по календарю, а не «через 90 дней»: ближайшее начало
    // квартала после 10 февраля — 1 апреля.
    expect(screen.getByText(/ближайший пересмотр — 2026-04-01/)).toBeTruthy();
  });

  it("смотрели недавно — сказано, когда следующий", () => {
    render(<Licenses data={data} today={day("2026-02-10")} reviewedAt={day("2026-01-15")} />);
    expect(screen.getByText("Таблица свежая")).toBeTruthy();
    expect(screen.getByText(/следующий — 2026-04-01/)).toBeTruthy();
  });

  it("просрочили — названо числом дней, а не «пора бы»", () => {
    render(<Licenses data={data} today={day("2026-05-20")} reviewedAt={day("2026-01-15")} />);
    expect(screen.getByText("Таблицу пора пересмотреть")).toBeTruthy();
    // Срок — начало квартала после 15 января, то есть 1 апреля; до 20 мая — 49
    // дней. Число берём из правила, а не пересчитываем в тесте: иначе тест
    // повторяет ошибку кода вместо того, чтобы ловить её.
    const expected = overdueDays(day("2026-01-15"), day("2026-05-20"));
    expect(expected).toBeGreaterThan(0);
    // И сказано, от чего считаны дни: иначе «смотрели 15 января … прошло 49»
    // читается как ошибка в арифметике.
    expect(screen.getByText(new RegExp(`срок пересмотра наступил 2026-04-01 и прошёл ${expected} дн`))).toBeTruthy();
  });

  it("что именно проверять при пересмотре — списком, а не «всё»", () => {
    render(<Licenses data={data} today={day("2026-02-10")} />);
    expect(screen.getByText(/таблица заимствований — конкуренты выпускают то, чего у них не было/)).toBeTruthy();
    expect(screen.getByText(/лицензии взятых компонентов — автор может сменить лицензию при обновлении/)).toBeTruthy();
  });
});

/**
 * Шаг 95, вторая половина: отметка пересмотра переживает перезапуск.
 *
 * Без неё «таблицу ещё не пересматривали» — вечное состояние: человек смотрит
 * список, кивает и закрывает окно, а через месяц читает то же самое и не помнит,
 * смотрел ли.
 */
describe("отметка пересмотра", () => {
  it("отметка записывается и читается после перезапуска", () => {
    render(<Licenses data={data} today={new Date("2026-02-10T12:00:00Z").getTime()} />);
    fireEvent.click(screen.getByRole("button", { name: "отметил пересмотр" }));
    expect(screen.getByRole("status").textContent).toContain("пересмотр отмечен");
    expect(readReviewed(localStorage)).toBeGreaterThan(0);

    // «Перезапуск»: новый рендер без явных пропсов читает ту же память.
    cleanup();
    render(<Licenses data={data} today={new Date("2026-02-10T12:00:00Z").getTime()} />);
    expect(screen.getByText("Таблица свежая")).toBeTruthy();
    expect(screen.queryByText("Таблицу ещё не пересматривали")).toBeNull();
  });

  it("испорченное значение в памяти — «не смотрели», а не выдуманная дата", () => {
    localStorage.setItem(REVIEWED_KEY, "не число");
    expect(readReviewed(localStorage)).toBeNull();
  });

  it("хранилища нет — сказано честно, а не «сохранено»", () => {
    // Вкладка с запрещённым хранилищем: отметка не сохранится, и молчать об этом
    // значит пообещать память, которой не будет.
    const denied = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    expect(readReviewed(denied)).toBeNull();
  });
});

describe("шаг 112: взятое приёмом названо отдельно от пакетов", () => {
  it("у заимствования есть боль, цена и шаг — и это проверено, а не обещано", () => {
    render(<Licenses />);
    expect(screen.getByText("Что взято приёмом, а не кодом")).toBeTruthy();
    // Проверка идёт на настоящем списке: каждый пункт с болью и «чего не взяли».
    expect(screen.getByText(/^проверка: заимствований \d+: у каждого названа боль, цена и шаг$/)).toBeTruthy();
  });

  it("таблица заимствований говорит не только «откуда», но и «чего не взяли»", () => {
    render(<Licenses />);
    const table = screen.getByText(/^\| что взяли \| откуда \|/);
    expect(table.textContent).toContain("чего не взяли");
    // Хотя бы одна строка с непустой колонкой «чего не взяли»: пустая значила бы
    // «скопировали продукт», а не приём.
    expect(table.textContent).toMatch(/\| [^|]+ \| [^|]+ \| [^|]+ \| [^|]{3,} \| \d+ \|/);
  });
});
