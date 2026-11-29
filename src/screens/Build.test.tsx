// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Build } from "./Build";

/**
 * «Сборка и проверки» (шаги 481/476), D-021 — шаг 93 плана подключения.
 *
 * Проверку, которая идёт двадцать минут, не запускают. Руководство, которое не
 * укладывается в тридцать минут, обещает больше, чем может.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("экран «Сборка»", () => {
  it("сумма бюджетов названа, и это ровно пять минут", () => {
    render(<Build />);
    expect(screen.getByText(/всего 300 секунд на всё/)).toBeTruthy();
    // Бюджет у каждой части есть — иначе «весь прогон» не с чем сравнивать.
    expect(screen.getByText(/тесты: бюджет 180 с, замера нет/)).toBeTruthy();
  });

  it("замера нет — так и сказано, а не подставлены числа (D-021)", () => {
    // Раньше экран показывал «тесты: 172 с из 180» и объявлял «прогон 263 с из
    // 300» — это были литералы в коде, а не замер. Диктор читал их как факт.
    render(<Build />);
    expect(screen.getByText(/Прогон не мерили/)).toBeTruthy();
    expect(screen.getByText(/замера нет: 4 частей не мерили — бюджет есть, доказательства нет/)).toBeTruthy();
    expect(screen.queryByText(/172 с/)).toBeNull();
    // «Не мерили» — не результат: объявлять его диктору как статус нечего.
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("рядом с бюджетом стоит граница «доказано / не доказано»", () => {
    render(<Build />);
    // Вердикты полные (машина, ОС, версия, дата), поэтому счётчик настоящий.
    expect(screen.getByText(/на этой машине доказано: 3 проверки/)).toBeTruthy();
  });

  it("отключать проверку ради скорости — не вариант, и это сказано", () => {
    render(<Build />);
    expect(
      screen.getByText(/не отключать проверку ради скорости: отключённая проверка не ловит ничего/),
    ).toBeTruthy();
  });

  it("рука за 30 минут складывается ровно в 30", () => {
    render(<Build />);
    expect(screen.getByText(/Рука за 30 минут: шагов 5, минут 30 из 30/)).toBeTruthy();
  });

  it("каждый шаг называет, что делать, если не уложился", () => {
    render(<Build />);
    // Пятый шаг: прогон не пропускать — его ловит CI, а не vitest.
    expect(screen.getByText(/прогон не пропускать: неиспользуемый импорт не ловит/)).toBeTruthy();
  });
});

describe("шаг 113: обещание без ссылки — названо, а не спрятано", () => {
  it("сводка называет обещание, у которого проверки нет", () => {
    render(<Build />);
    expect(screen.getByText(/обещания без опоры: без проверки: помощь приходит одним письмом/)).toBeTruthy();
  });

  it("у каждого обещания видно, чем оно проверено — или что не проверено", () => {
    render(<Build />);
    expect(screen.getByText(/удаление перечисляет, что уйдёт — test:src\/components\/UninstallCard\.test\.tsx/)).toBeTruthy();
    expect(screen.getByText(/помощь приходит одним письмом — проверки нет/)).toBeTruthy();
  });

  it("новое обещание нельзя добавить поверх недоказанного — и сказано почему", () => {
    render(<Build />);
    expect(screen.getByText(/можно ли добавить новое обещание: нельзя: недоказанных 1 \(«помощь приходит одним письмом»\) — сначала доказать или заменить/)).toBeTruthy();
    // А вместо недоказанного — можно, и список не растёт.
    expect(screen.getByText(/а если вместо недоказанного: можно: новое обещание заменяет недоказанное/)).toBeTruthy();
  });
});
