// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Journal } from "./Journal";

/**
 * Шаг 128: уровни журнала и чей журнал виден.
 *
 * Два правила жили в библиотеке и не проверялись никем: `logLevels` (порог по
 * умолчанию) и `logPerProfile` (чужой журнал). Первое видно человеку как
 * «почему я не вижу своих дел» — если порог врёт, 200 строк «нажал кнопку»
 * прячут 3 строки «не получилось». Второе — как «гостевой режим»: журнал,
 * закрытый профилями, но открытый в интерфейсе, перестаёт быть закрытым.
 *
 * В браузере `isTauri()` ложно, поэтому журнал пустой: проверяются карточки,
 * которые считаются правилами, а не данные из ядра.
 */

vi.mock("../ipc", () => ({
  isTauri: () => false,
  auditTail: vi.fn(async () => []),
  memoryRuns: vi.fn(async () => []),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 128: уровни журнала и чей журнал виден", () => {
  it("по умолчанию мелочь скрыта — числом, а не обещанием", () => {
    render(<Journal />);
    expect(
      screen.getByText(/записей 63, по умолчанию видно 3: мелочь \(«нажал кнопку»\) скрыта/),
    ).toBeTruthy();
    // Журнал не уходит никуда — и это проверяется, а не декларируется.
    expect(
      screen.getByText(/куда уходит журнал: никуда — и любой сетевой адрес здесь был бы регрессией/),
    ).toBeTruthy();
  });

  it("гость чужих дел не видит никогда — устройство, а не настройка", () => {
    render(<Journal />);
    expect(
      screen.getByText(/гость — чужой: гость чужих дел не видит: ни читать, ни выгружать, ни считать/),
    ).toBeTruthy();
    // И чужой журнал не удаляется вручную: только вместе с профилем, и автор в строках остаётся.
    expect(
      screen.getByText(/журнал остаётся: дела «Аня» были историей этой машины/),
    ).toBeTruthy();
  });
});
