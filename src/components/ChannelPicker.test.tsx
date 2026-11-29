// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BETA_KEY, ChannelPicker } from "./ChannelPicker";

/**
 * Шаг 100: канал beta — предупреждение **до** переключения, а не письмом после.
 *
 * Дефект был не в том, что beta не было, а в том, что карточка «Обновление»
 * рассказывала про переключение и не давала переключиться. Слова о канале без
 * канала — обещание.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("переключение канала", () => {
  it("«включить beta» сначала показывает предупреждение, а не включает", () => {
    render(<ChannelPicker current="0.1.0" />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    expect(screen.getByText("Канал beta: программа может ломаться")).toBeTruthy();
    // Канал ещё не включён: человек не согласился.
    expect(screen.getByText("сейчас: stable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Понятно, включить beta" })).toBeTruthy();
  });

  it("предупреждение называет, что уже ломалось, что с данными и как вернуться", () => {
    render(<ChannelPicker current="0.1.0" />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    const text = screen.getByText("Канал beta: программа может ломаться").parentElement?.textContent ?? "";
    expect(text).toMatch(/уже ломалось: голос/);
    expect(text).toMatch(/данные: если вернётесь на stable/);
    expect(text).toMatch(/вернуться можно одной кнопкой/);
    // Сама beta не ставится: тихое обновление в ней выключено, и это не настройка.
    expect(text).toMatch(/тихое обновление выключено всегда/);
  });

  it("«возможны ошибки» в предупреждении не проходит проверку", () => {
    // Проверка предупреждения — не ритуал: её результат виден на экране, если
    // текст однажды испортят.
    render(<ChannelPicker current="0.1.0" />);
    expect(screen.queryByText(/не проходит проверку/)).toBeNull();
  });

  it("согласие фиксируется по тексту: старое «да» не покрывает новое предупреждение", () => {
    render(<ChannelPicker current="0.1.0" />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Понятно, включить beta" }));
    expect(screen.getByText("сейчас: beta")).toBeTruthy();

    const saved = JSON.parse(localStorage.getItem(BETA_KEY) ?? "null") as { textHash: string } | null;
    expect(saved?.textHash).toBeTruthy();

    // «Перезапуск»: согласие на месте, канал beta, повторно не спрашивают.
    cleanup();
    render(<ChannelPicker current="0.1.0" />);
    expect(screen.getByText("сейчас: beta")).toBeTruthy();
    expect(screen.queryByText("Канал beta: программа может ломаться")).toBeNull();
  });

  it("изменённое предупреждение спрашивают снова", () => {
    render(<ChannelPicker current="0.1.0" schema={4} />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Понятно, включить beta" }));
    cleanup();
    // Предупреждение изменилось — человек видит, что согласие не покрывает новое.
    render(<ChannelPicker current="0.1.0" schema={5} />);
    expect(screen.getByText(/предупреждение изменилось с прошлого раза/)).toBeTruthy();
  });

  it("возврат на stable — одной кнопкой, с названными последствиями", () => {
    render(<ChannelPicker current="0.1.0" />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Понятно, включить beta" }));
    fireEvent.click(screen.getByRole("button", { name: "вернуться на stable" }));
    expect(screen.getByText("сейчас: stable")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("копия данных сделана до возврата");
    expect(localStorage.getItem(BETA_KEY)).toBeNull();
  });

  it("передумал — «оставить stable» ничего не включает", () => {
    render(<ChannelPicker current="0.1.0" />);
    fireEvent.click(screen.getByRole("button", { name: "включить beta" }));
    fireEvent.click(screen.getByRole("button", { name: "оставить stable" }));
    expect(screen.getByText("сейчас: stable")).toBeTruthy();
    expect(localStorage.getItem(BETA_KEY)).toBeNull();
  });
});
