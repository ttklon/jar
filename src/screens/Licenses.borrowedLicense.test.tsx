// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Licenses } from "./Licenses";

/**
 * Шаг 129: лицензия для **кода**, а не для приёма.
 *
 * `borrowed` (шаг 112) отвечает на вопрос «что мы взяли приёмом и чего не
 * взяли». Следующий вопрос — «а если понадобится взять код» — решается не
 * вкусом, а лицензией, и решается молча, если не назвать ответ заранее.
 *
 * Проверяется результат правила: девять строк таблицы — все идеи (кода в
 * сборке нет), и у трёх лицензий видна **цена** решения, а не запрет.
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

describe("шаг 129: приём — идея, код — лицензия", () => {
  it("девять строк проверены: идей девять, кода ноль", () => {
    render(<Licenses today={Date.UTC(2026, 10, 20)} reviewedAt={null} />);
    expect(
      screen.getByText(/проверка таблицы: строк 9: идей 9, кода 0 — чужих лицензий в сборке нет/),
    ).toBeTruthy();
    // Строка названа источником и основанием — иначе «взяли приём» и «скопировали продукт» неразличимы.
    expect(
      screen.getByText(/одно поле как вход — Raycast — взято как идея, кода не брали/),
    ).toBeTruthy();
  });

  it("цена решения названа, а не запрет: gpl меняет сборку", () => {
    render(<Licenses today={Date.UTC(2026, 10, 20)} reviewedAt={null} />);
    expect(
      screen.getByText(/gpl: сборка обязана стать gpl: придётся открывать исходники, включая свои изменения/),
    ).toBeTruthy();
    // «Неизвестно» — это «не проверяли», а не «наверное, можно».
    expect(
      screen.getByText(/unknown: сначала узнать лицензию: «неизвестно» — это «не проверяли»/),
    ).toBeTruthy();
  });
});
