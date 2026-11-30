// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { People } from "./People";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

describe("шаг 147: пример правки факта", () => {
  it("показывает заранее новое значение и сохранение повторов", () => {
    render(<People />);
    expect(screen.getByText("Это пример; факты в вашей памяти здесь не меняются.")).toBeTruthy();
    expect(screen.getByText("до правки: D:\\Отчёты станет D:\\Отчёты 2024; 7 повторов останутся")).toBeTruthy();
    expect(screen.getByText(/пустое значение: новое значение пустое — так нельзя/)).toBeTruthy();
  });

  it("объединяет пример с существующим фактом без дубля", () => {
    render(<People />);
    expect(screen.getByText("после правки: поправлено: D:\\Отчёты → D:\\Отчёты 2024. Такой факт уже был — объединил")).toBeTruthy();
    expect(screen.getByText(/объединено — да; привычек осталось 1/)).toBeTruthy();
    expect(screen.getByText(/та же правка по обоим спискам: получилось/)).toBeTruthy();
  });

  it("не создаёт новый факт при изменении регистра или неизвестном ключе", () => {
    render(<People />);
    expect(screen.getByText("правка только регистра: оставил как есть: d:\\отчёты — то же самое")).toBeTruthy();
    expect(screen.getByText("правка того, чего нет: нечего править: folder:E:\\нет нет в памяти")).toBeTruthy();
  });
});
