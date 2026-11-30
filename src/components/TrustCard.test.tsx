// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { memoryRuns } from "../ipc";
import { TrustCard } from "./TrustCard";

vi.mock("../ipc", () => ({ memoryRuns: vi.fn() }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(() => {
  cleanup();
  vi.mocked(memoryRuns).mockReset();
});

describe("карточка доверия", () => {
  /** D-049, шаг 160: успешные запуски не доказывают ручное подтверждение. */
  it("не выводит разрешение из успешных запусков и не обещает работающего правила", () => {
    vi.mocked(memoryRuns).mockResolvedValue([
      { id: 1, kind: "plan", subject: "удалить файлы", started_ms: 1, finished_ms: 2, outcome: "ok", steps: [] },
      { id: 2, kind: "plan", subject: "удалить файлы", started_ms: 3, finished_ms: 4, outcome: "ok", steps: [] },
    ]);
    render(<TrustCard />);
    expect(screen.getByText(/Журнал запусков не хранит подтверждения человеком/)).toBeTruthy();
    expect(screen.getByText(/Учёт доверия и автоматический запуск по расписанию пока не подключены/)).toBeTruthy();
    expect(screen.queryByText(/правило создано|сработает само|каждое дело спросит подтверждение/)).toBeNull();
    expect(screen.queryByText(/удалить файлы/)).toBeNull();
    expect(memoryRuns).not.toHaveBeenCalled();
  });

  it("не зависит от доступности истории и не называет её пустой", () => {
    vi.mocked(memoryRuns).mockImplementation(() => Promise.reject(new Error("база недоступна")));
    render(<TrustCard />);
    expect(screen.getByText(/по успешным делам нельзя определить/)).toBeTruthy();
    expect(screen.queryByText(/пока ничего|считаю/)).toBeNull();
    expect(memoryRuns).not.toHaveBeenCalled();
  });
});
