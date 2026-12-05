// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
const native = vi.hoisted(() => ({ enabled: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./ipc", () => ({ isTauri: () => native.enabled }));
vi.mock("./screens/Voice", () => ({ Voice: (props: { simple?: boolean; widget?: boolean }) => <div data-testid="conversation">{`${props.simple}:${props.widget}`}</div> }));
import { Widget } from "./Widget";

afterEach(() => { cleanup(); invoke.mockReset(); native.enabled = true; });

describe("отдельная панель", () => {
  it("содержит один движок разговора и открывает настройки через ядро", async () => {
    invoke.mockResolvedValue(undefined);
    render(<Widget />);
    expect(screen.getAllByTestId("conversation")).toHaveLength(1);
    expect(screen.getByTestId("conversation").textContent).toBe("true:true");
    fireEvent.click(screen.getByRole("button", { name: "Настройка" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_setup"));
  });
  it("показывает ошибку открытия настроек", async () => {
    invoke.mockRejectedValue(new Error("нет окна"));
    render(<Widget />);
    fireEvent.click(screen.getByRole("button", { name: "Настройка" }));
    expect((await screen.findByRole("alert")).textContent).toContain("нет окна");
  });
  it("предупреждает об ограничениях браузера", () => {
    native.enabled = false;
    render(<Widget />);
    expect(screen.getByRole("note").textContent).toContain("глобальные клавиши здесь недоступны");
  });
});
