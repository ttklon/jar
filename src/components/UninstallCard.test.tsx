// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UninstallCard } from "./UninstallCard";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

describe("карточка удаления", () => {
  /** D-063, шаг 172: фиктивный выбор не управляет деинсталлятором и не обещает итог. */
  it("не выдаёт примеры и кнопки выбора за удаление или реальные данные", () => {
    render(<UninstallCard />);
    const card = screen.getByRole("region", { name: "Удаление программы" });
    expect(card.textContent).toContain("ничего не удаляет");
    expect(card.textContent).toContain("не передаёт выбор в деинсталлятор");
    expect(card.textContent).toContain("не проверяет их состав, размер или сохранность");
    expect(card.textContent).toContain("Автоматическое удаление записи автозапуска не подтверждено");
    expect(card.textContent).not.toMatch(/4\.1 ГБ|memory\.md|убирается всегда|после удаления не остаётся/);
    expect(screen.queryByRole("button", { name: "удалить всё" })).toBeNull();
    expect(screen.queryByRole("button", { name: "оставить данные" })).toBeNull();
  });

  it("различает деинсталляцию, portable и пользовательские данные", () => {
    render(<UninstallCard />);
    const card = screen.getByRole("region", { name: "Удаление программы" });
    expect(card.textContent).toContain("меню трея «Выход»");
    expect(card.textContent).toContain("через настройки Windows");
    expect(card.textContent).toContain("portable-версию — удалением распакованных файлов программы");
    expect(card.textContent).toContain("%LOCALAPPDATA%\\ZShelper");
    expect(card.textContent).toContain("сохраните важные данные");
  });

  /** D-064, шаг 172: userAgent не подтверждает наличие WebView2. */
  it("не выдаёт userAgent или подставные числа за проверку машины", () => {
    render(<UninstallCard />);
    const card = screen.getByRole("region", { name: "Удаление программы" });
    expect(card.textContent).toContain("Наличие WebView2, свободное место и совместимость этой машины здесь не проверяются");
    expect(card.textContent).not.toMatch(/нет WebView2|ничего не мешает|4\.1 ГБ/);
  });
});
