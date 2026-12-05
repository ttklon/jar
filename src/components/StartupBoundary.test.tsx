// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StartupBoundary } from "./StartupBoundary";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("ошибка интерфейса", () => {
  it("показывает ошибку React вместо пустого окна", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Broken(): never { throw new Error("test failure"); }
    render(<StartupBoundary><Broken /></StartupBoundary>);
    expect(screen.getByRole("alert").textContent).toContain("Не удалось открыть интерфейс");
    expect(screen.getByRole("button", { name: "Перезагрузить окно" })).toBeTruthy();
    expect(screen.queryByText(/test failure/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Показать технические подробности" }));
    expect(screen.getByText(/test failure/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Скрыть подробности" }));
    expect(screen.queryByText(/test failure/)).toBeNull();
  });

  it("не скрывает работающий интерфейс", () => {
    render(<StartupBoundary><p>Интерфейс работает</p></StartupBoundary>);
    expect(screen.getByText("Интерфейс работает")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
