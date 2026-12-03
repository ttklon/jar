// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PauseSwitch } from "./PauseSwitch";

afterEach(cleanup);

describe("D-105, шаг 194: недоступная общая пауза", () => {
  it("не обещает остановку и не предлагает опасную кнопку", () => {
    render(<PauseSwitch />);
    expect(screen.getByText(/Общая пауза временно недоступна/).textContent).toContain("микрофон");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("ядро отклоняет старую команду для обоих значений, не меняя состояние", () => {
    const ipc = readFileSync("src-tauri/src/ipc.rs", "utf8");
    const body = ipc.slice(ipc.indexOf("pub fn set_paused("), ipc.indexOf("/// Что пауза останавливает"));
    expect(body).toContain("Result<bool, String>");
    expect(body).toContain("Err(");
    expect(body).not.toContain("state.0");
  });
});
