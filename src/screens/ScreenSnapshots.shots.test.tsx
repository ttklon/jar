// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ScreenSnapshots } from "./ScreenSnapshots";

/**
 * Шаг 141: снимок экрана живёт по отпечатку разметки, а не по дате.
 *
 * Скриншот в документации — самый быстрый способ соврать: кнопка переехала,
 * надпись изменилась, тема стала светлой — а снимок остался. Человек ищет на
 * экране то, чего нет, и решает, что у него старая версия.
 *
 * Проверяются все четыре исхода правила — свежий, переснять, помечен, убрать —
 * и то, что устаревший **без пометки** назван ошибкой, а не мелочью.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 141: снимок по отпечатку, а не по дате", () => {
  it("совпал отпечаток — снимок текущий; разошёлся — переснять", () => {
    render(<ScreenSnapshots />);
    expect(screen.getByText(/свежий: Экран «Просьба» — снимок текущий/)).toBeTruthy();
    expect(
      screen.getByText(/переснять: Экран «Журнал» — снимок устарел, переснять или пометить/),
    ).toBeTruthy();
  });

  it("помеченный называет версию, исчезнувший экран убирают", () => {
    render(<ScreenSnapshots />);
    // Без версии в подписи пометка читается как «текущий снимок».
    expect(
      screen.getByText(/помечен: Экран «Настройки» — снимок до версии 0\.2\.0: детали могли измениться/),
    ).toBeTruthy();
    expect(screen.getByText(/убрать: Экрана «Старый экран» больше нет/)).toBeTruthy();
  });

  it("устаревший без пометки — ошибка, а не мелочь", () => {
    render(<ScreenSnapshots />);
    expect(
      screen.getByText(/устарели без пометки: Журнал — по такому снимку ищут кнопку, которой нет/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /не оставлять снимок удалённого экрана «на память»/,
      ),
    ).toBeTruthy();
  });
});
