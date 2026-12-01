// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Welcome } from "./Welcome";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
afterEach(cleanup);

// Шаг 174. Исторический D-031 связан с тестом медианы в src-tauri/src/perf.rs;
// причина прежних скачков времени CI не установлена, эта проверка UI её не доказывает.
describe("страница возможностей и ограничений", () => {
  // D-069: проверка формы текста не доказывает работу функций на устройстве.
  it.each(["ядро", "браузер"])("показывает интерфейс и пределы без ложной гарантии (%s)", (source) => {
    render(<Welcome source={source} onStart={() => undefined} onOpen={() => undefined} />);
    const section = within(screen.getByRole("region", { name: "Возможности и ограничения" }));
    expect(section.getByText("Что можно открыть")).toBeTruthy();
    expect(section.getByText("Что важно знать")).toBeTruthy();
    expect(section.getByText(/не подтверждает их работу на вашем устройстве/)).toBeTruthy();
    expect(section.getByText(/запись в каталоге не гарантирует/i)).toBeTruthy();
    expect(section.getByText(/не каждое действие можно отменить/i)).toBeTruthy();
    expect(section.getByText(/не всё работает без сети/i)).toBeTruthy();
    expect(section.queryByText(/нарушений нет|плохая страница|пять шагов|кнопка «вернуть»/)).toBeNull();
  });
});
