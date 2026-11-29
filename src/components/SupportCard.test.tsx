// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SupportCard } from "./SupportCard";

afterEach(cleanup);

describe("шаг 109: помощь одним письмом", () => {
  it("вопросы заданы с причиной «зачем», а не списком галочек", () => {
    render(<SupportCard />);
    expect(screen.getByText(/обязательно: Что вы просили\? Напишите фразу, как говорили\./)).toBeTruthy();
    expect(screen.getByText(/зачем: «не работает» не отличает отказ от неверного результата/)).toBeTruthy();
  });

  it("память в архив не попадает, и отказ назван по имени", () => {
    render(<SupportCard />);
    expect(screen.getByText(/не положено в архив: memory\.md — память для разбора не нужна/)).toBeTruthy();
    // И обратное: журнал в архиве есть.
    expect(screen.getByText(/journal-24h\.log: журнал за сутки, секреты вычищены/)).toBeTruthy();
  });

  it("перед отправкой полные пути проверяются по тому же тексту, что видно", () => {
    render(<SupportCard />);
    expect(screen.getByText("проверка перед отправкой: полных путей в манифесте нет")).toBeTruthy();
  });

  it("ответ строится по состоянию дела: воспроизвели — делать ничего не нужно", () => {
    render(<SupportCard />);
    fireEvent.click(screen.getByRole("button", { name: "проверили: воспроизводится" }));
    const line = screen.getByRole("status").textContent ?? "";
    expect(line).toMatch(/воспроизвели у себя: дефект наш/);
    // Одно действие, а не три: сейчас от человека ничего не нужно.
    expect(line).not.toMatch(/Сейчас нужно одно/);
  });

  it("первый ответ — ровно одно действие, и оно про отчёт", () => {
    render(<SupportCard />);
    const line = screen.getByRole("status").textContent ?? "";
    expect(line).toMatch(/Сейчас нужно одно: нажмите «скопировать отчёт» на экране дела/);
  });
});
