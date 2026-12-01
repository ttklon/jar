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

describe("portable и установленная версия", () => {
  /** D-066, шаг 173: описание совпадает с текущим пакетом, не учебным примером. */
  it("не обещает данные рядом с exe, автоматическое обновление или подпись", () => {
    render(<Requirements />);
    const section = screen.getByRole("region", { name: "Установка и данные" });
    expect(section.textContent).toContain("данные и логи могут сохраняться вне неё");
    expect(section.textContent).toContain("%LOCALAPPDATA%\\ZShelper");
    expect(section.textContent).toContain("Автоматического обновления внутри приложения пока нет");
    expect(section.textContent).toContain("не имеет подтверждённой Authenticode-подписи");
    expect(section.textContent).toContain("не подтверждает издателя");
    expect(section.textContent).not.toMatch(/портативная — E:|обновление ставится в фоне|нарушений нет — портативная/);
  });
});
