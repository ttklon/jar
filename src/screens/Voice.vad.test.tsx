// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Voice } from "./Voice";

/**
 * Шаг 135: когда это речь, а когда шум (D-027, шаг 135).
 *
 * Без этого правила режим «слушаю всегда» пишет часы тишины, а «конец фразы по
 * первой паузе» рвёт её на куски: приложение слышит «сделай» и «это» отдельно.
 *
 * Проверяется прогоном на синтетическом сигнале, а не обещанием: хлопок дверью
 * короче порога и не становится задачей; пауза между словами фразу не рвёт;
 * предел одной фразы назван числом.
 *
 * Подключение нашло дефект (D-027): время события считалось по числу событий, а
 * не по кускам, и строка печатала «start@40мс» рядом с «начало не короче
 * 200 мс» — противоречие на одной строке.
 */

vi.mock("../ipc", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return { ...real, isTauri: () => true, auditTail: vi.fn(async () => []) };
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 135: речь, а не шум", () => {
  it("хлопок дверью — не задача, фраза начинается на 200 мс, а не на 40 (D-027)", async () => {
    render(<Voice />);
    await waitFor(() => screen.getByText(/Когда это речь, а когда шум/), { timeout: 3000 });
    expect(
      screen.getByText(/хлопок дверью \(120 мс громко\): ни одного события — короче порога, поэтому не задача/),
    ).toBeTruthy();
    // Числа на строке обязаны согласоваться: 200 мс порога — и `start@200мс`.
    expect(
      screen.getByText(/фраза с паузой 400 мс: start@200мс, end@1720мс/),
    ).toBeTruthy();
  });

  it("пауза между словами фразу не рвёт, а предел назван числом", async () => {
    render(<Voice />);
    await waitFor(() => screen.getByText(/Когда это речь, а когда шум/), { timeout: 3000 });
    expect(
      screen.getByText(/пауза между словами не рвёт фразу, конец только после настоящей тишины/),
    ).toBeTruthy();
    expect(
      screen.getByText(/предел одной фразы: 30 с — дальше закрываем сами, иначе забытый микрофон пишет комнату/),
    ).toBeTruthy();
  });
});
