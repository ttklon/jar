// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { RunningStrip } from "./RunningStrip";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

// D-075, шаг 177: история не подтверждает живое выполнение или ожидание ответа.
describe("плашка записей истории", () => {
  it("без незавершённых, противоречивых записей и предела выборки не делает заявления о состоянии", () => {
    render(<RunningStrip />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("показывает имя записи и не выдаёт её за активное дело", () => {
    render(<RunningStrip unfinished={[{ id: 1, subject: "уборка загрузок" }]} />);
    const section = within(screen.getByRole("status", { name: "Записи истории" }));
    expect(section.getByText("Записи без отметки завершения:")).toBeTruthy();
    expect(section.getByText("уборка загрузок")).toBeTruthy();
    expect(section.getByText(/не подтверждение, что дело сейчас выполняется или ждёт ответа/)).toBeTruthy();
    expect(section.getByText(/после сбоя запись может остаться незавершённой/i)).toBeTruthy();
    expect(section.queryByText(/шаг \d+ из|ждёт вашего ответа|дело идёт/)).toBeNull();
  });

  it("противоречие между running и отметкой завершения названо отдельно", () => {
    render(<RunningStrip inconsistent={[{ id: 5, subject: "архив" }]} />);
    expect(screen.getByText("Записи с противоречивым состоянием:")).toBeTruthy();
    expect(screen.getByText("архив")).toBeTruthy();
  });

  // D-076, шаг 177: десять прочитанных записей не доказывают полноту списка.
  it("предупреждает о достигнутом пределе, даже если незавершённых записей не найдено", () => {
    render(<RunningStrip atLimit />);
    expect(screen.getByText(/достигнут предел выборки/i)).toBeTruthy();
    expect(screen.getByText(/только 10 последних записей/i)).toBeTruthy();
    expect(screen.queryByText(/ничего не происходит|все дела завершены/i)).toBeNull();
  });
});
