// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SelfCheckCard } from "./SelfCheck";

/**
 * Шаг 133: один словарь причин отказа (D-026, шаг 133).
 *
 * До этого «нет места», «не хватает диска» и «мало свободного» были тремя
 * разными бедами, и каждую приходилось понимать заново. Проверяется то, что
 * человек читает: у каждой из шести причин есть и название, и действие, и
 * **хозяин** — остановка человеком названа его решением, а не поломкой.
 *
 * Подключение нашло дефект (D-026): экран печатал сырой код `no-rights`
 * вместо русского слова. Код в ответе человеку — это внутренний словарь,
 * выданный за ответ.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 133: шесть причин, у каждой действие и хозяин", () => {
  it("у причины есть действие, а у остановки — что это не ошибка", () => {
    render(<SelfCheckCard />);
    expect(
      screen.getByText(
        /нет программы \(наша поломка\): скачайте движок на экране «Модели» — приложение умеет это само/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /нет места \(настройка машины\): освободите место или выберите другой диск — здесь не хватает/,
      ),
    ).toBeTruthy();
  });

  it("системный текст переводится в наше слово, а не в код (D-026)", () => {
    render(<SelfCheckCard />);
    expect(
      screen.getByText(/причина из системного текста: «Access is denied» → нет прав/),
    ).toBeTruthy();
    // «net::ERR_ACCESS_DENIED» — это права, а не сеть: повтор её не вылечит.
    expect(
      screen.getByText(/«net::ERR_ACCESS_DENIED» → нет прав \(права раньше сети: повтор не поможет\)/),
    ).toBeTruthy();
    // Неизвестное не выдумывается.
    expect(
      screen.getByText(/неизвестный текст → не удалось узнать причину — подробности в журнале/),
    ).toBeTruthy();
  });

  it("словарь проверен на себе: пустых причин нет", () => {
    render(<SelfCheckCard />);
    expect(
      screen.getByText(/проверка словаря: причин 6, у каждой есть и название, и действие — пустых нет/),
    ).toBeTruthy();
  });
});
