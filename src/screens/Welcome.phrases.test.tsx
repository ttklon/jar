// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Welcome } from "./Welcome";
import { NEEDED, phrases } from "../lib/starterPage";

/**
 * Примеры на первом экране — ориентиры, не проверка их выполнения.
 *
 * Проверяется не вёрстка, а обещание страницы: фраз действительно двадцать, они
 * доступны до настройки, но их результат не обещается.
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

describe("первый экран: двадцать фраз", () => {
  it("все двадцать фраз правила видны на первом экране", () => {
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    const all = phrases();
    expect(all).toHaveLength(NEEDED);
    for (const phrase of all) {
      expect(screen.getByText(`«${phrase}»`)).toBeTruthy();
    }
  });

  it("фразы сгруппированы, но не обещают неподтверждённый результат", () => {
    render(<Welcome source="ядро" onStart={() => {}} onOpen={() => {}} />);
    expect(screen.getByText("навести порядок")).toBeTruthy();
    expect(screen.getByText(/не проверка выполнения/)).toBeTruthy();
    expect(screen.queryByText(/файлы разложены или удалены в корзину/)).toBeNull();
  });
});
