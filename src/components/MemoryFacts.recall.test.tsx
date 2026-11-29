// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryFacts } from "./MemoryFacts";

/**
 * Шаг 134: поиск по памяти словами человека.
 *
 * В памяти лежит `folder:D:\Отчёты`, а человек ищет «отчеты» — без диска, без
 * слэшей, без «ё» и без точного регистра. Наивный поиск подстрокой этого не
 * находит, и человек делает вывод «приложение не помнит», хотя помнит.
 *
 * Проверяется главное различие, ради которого модуль написан: три разных
 * «ничего» — пустая память, пустой вопрос и не то слово — это три разных
 * факта, и лечить их надо по-разному.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 134: поиск словами человека", () => {
  it("«папка с отчетами» находит «Отчёты» — без диска, слэшей и «ё»", () => {
    render(<MemoryFacts />);
    expect(
      screen.getByText(/нашлось 2 факта по запросу «папка с отчетами»/),
    ).toBeTruthy();
    expect(screen.getByText(/найдено: папка «Отчёты» — совпало: папк, отчет/)).toBeTruthy();
  });

  it("три разных «ничего» не схлопываются в одно", () => {
    render(<MemoryFacts />);
    expect(screen.getByText(/память пуста: память пуста — искать нечего/)).toBeTruthy();
    expect(
      screen.getByText(/вопрос пустой: скажите, что искать, — например «отчёты» или «фото»/),
    ).toBeTruthy();
    expect(
      screen.getByText(/не то слово: по запросу «марсианский грунт» ничего не нашлось/),
    ).toBeTruthy();
  });

  it("показано не больше пяти, и остаток назван, а не спрятан", () => {
    render(<MemoryFacts />);
    expect(
      screen.getByText(/показываю не больше 5: остальное — «уточните запрос», а не «всё, что нашлось»/),
    ).toBeTruthy();
  });
});
