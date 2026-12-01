// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RightNowCard } from "./RightNowCard";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

// D-077, шаг 177: запись после сбоя — не живой статус и не доказательство, что всё стоит.
describe("карточка «Что сейчас»", () => {
  it("не выдаёт отсутствие записи или старую запись за реальное состояние", () => {
    render(<RightNowCard />);
    expect(screen.getByText(/не проверяет текущее состояние всех дел или ожидание ответа/i)).toBeTruthy();
    expect(screen.getByText(/запись без завершения в истории может остаться после сбоя/i)).toBeTruthy();
    expect(screen.getByText(/часть изменений могла уже произойти/i)).toBeTruthy();
    expect(screen.queryByText(/ничего не происходит|делается сейчас|загрузится при первом деле/i)).toBeNull();
  });
});
