// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Requirements } from "./Requirements";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

describe("требования и слабая машина", () => {
  /** D-065, шаг 173: фиктивные машины, расход батареи и режим не являются измерениями. */
  it("честно отделяет непроверенную слабую машину от реальных измерений", () => {
    render(<Requirements />);
    expect(screen.getByText(/работа на компьютере с 4 ГБ оперативной памяти пока не подтверждена/i)).toBeTruthy();
    const measures = screen.getByRole("region", { name: "Замеры и производительность" });
    expect(measures.textContent).toContain("не измеряет скорость, расход батареи или свободное место");
    expect(measures.textContent).toContain("не проверяет работу на трёх машинах");
    expect(measures.textContent).not.toMatch(/%\/час|ноутбук 2015|замеры раз в 5000|0 фактов/);
    expect(screen.queryByRole("button", { name: "экономный" })).toBeNull();
    expect(screen.queryByRole("button", { name: "обычная машина" })).toBeNull();
  });

  /** D-066, шаг 173: примеры дисков и журнала не выдаются за состояние устройства. */
  it("не подставляет диски, ошибки журнала или результат проверки WebView2", () => {
    render(<Requirements />);
    const root = screen.getByText("Требования и слабая машина").closest("div")?.parentElement;
    expect(root?.textContent).not.toMatch(/свободно 240|Предлагаю хранить на D:|последняя ошибка: нет записей/);
    expect(screen.queryByRole("button", { name: "в журнале «нет WebView2»" })).toBeNull();
    expect(screen.getByText(/этот экран не проверяет его наличие и не читает журнал запуска/i)).toBeTruthy();
    expect(screen.getByText(/не отключайте защиту Windows ради запуска/i)).toBeTruthy();
  });
});
