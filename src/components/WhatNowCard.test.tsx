// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WhatNowCard } from "./WhatNowCard";

/**
 * Шаг 427: кнопка «покажи, что ты сейчас делаешь».
 *
 * Проверяется то, что человек видит: до нажатия ответа нет (это ответ на
 * просьбу, а не ещё одна сводка), после — где дело и сколько осталось, и ни
 * слова про прошлое.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

const at = new Date(2026, 10, 20, 9, 12).getTime();

describe("кнопка «покажи»", () => {
  it("до нажатия ничего не обещает, но говорит, откуда ответ", () => {
    render(<WhatNowCard screen={{ running: false }} now={() => at} />);
    // Человек должен видеть, что ответ будет по настоящим данным.
    expect(screen.getByText(/флаг запуска: дело идёт или нет/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("идёт дело — что делается и сколько шагов в нём", () => {
    render(
      <WhatNowCard
        screen={{ running: true, goal: "уборка загрузок", total: 4, since: at - 30_000, doing: "удаляю старые файлы" }}
        now={() => at}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    const said = screen.getByRole("status").textContent ?? "";
    expect(said).toContain("уборка загрузок");
    expect(said).toContain("удаляю старые файлы");
    // Номера шага нет — и это сказано, а не оставлено на догадку.
    expect(said).toContain("приложение не сообщает");
  });

  it("отчёт пришёл — тогда и шаг настоящий", () => {
    render(
      <WhatNowCard
        screen={{ running: true, goal: "уборка", total: 4, done: 2, since: at - 30_000 }}
        now={() => at}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    const said = screen.getByRole("status").textContent ?? "";
    expect(said).toContain("шаг 3 из 4");
    expect(said).toContain("осталось 1 шаг");
  });

  it("ничего не идёт — «жду фразу», а не пустой блок", () => {
    render(<WhatNowCard screen={{ running: false }} now={() => at} />);
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    expect(screen.getByRole("status").textContent).toContain("жду вашу фразу");
  });

  it("кнопка ничего не меняет: состояние экрана то же после нажатия", () => {
    // Не «вызвали ли stop» — а «карточка не просит ничего менять»: она получила
    // снимок состояния и вернула строки.
    const snap = { running: true, goal: "уборка", total: 2, done: 0 };
    const before = JSON.stringify(snap);
    render(<WhatNowCard screen={snap} now={() => at} />);
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    expect(JSON.stringify(snap)).toBe(before);
  });

  it("ответ обновляется, когда состояние изменилось", () => {
    const { rerender } = render(<WhatNowCard screen={{ running: true, goal: "чистка", total: 2 }} now={() => at} />);
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    expect(screen.getByRole("status").textContent).toContain("оценки нет");
    rerender(<WhatNowCard screen={{ running: true, goal: "чистка", total: 2, done: 1 }} now={() => at} />);
    fireEvent.click(screen.getByRole("button", { name: "покажи" }));
    expect(screen.getByRole("status").textContent).toContain("шаг 2 из 2");
  });
});
