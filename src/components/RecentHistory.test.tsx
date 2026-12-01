// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { RunRecord } from "../ipc";
import { outcomeLabel, RecentHistory } from "./RecentHistory";

afterEach(cleanup);

function record(id: number, outcome: string, finished_ms: number | null = 100): RunRecord {
  return { id, kind: "plan", subject: `дело ${id}`, started_ms: 0, finished_ms, outcome, steps: [] };
}

// D-078, D-079, шаг 178: не называем человека отсутствовавшим и не скрываем другие итоги.
describe("снимок записей с отметкой завершения", () => {
  it("не показывает пустой список как доказательство отсутствия дел", () => {
    render(<RecentHistory runs={[record(1, "running", null)]} />);
    expect(screen.queryByText(/записи с отметкой завершения/i)).toBeNull();
    expect(screen.queryByText(/ничего не происходило/i)).toBeNull();
  });
  it("оставляет неизвестные, противоречивые и отменённые записи видимыми", () => {
    render(<RecentHistory runs={[record(1, "ok"), record(2, "cancelled"), record(3, "running"), record(4, "ok-but-failed"), record(5, "running", null)]} />);
    const summary = screen.getByText("Записи с отметкой завершения (4)");
    const details = summary.closest("details")!;
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(screen.getByText("дело 1 — записан итог «ok»")).toBeTruthy();
    expect(screen.getByText("дело 2 — записана отмена")).toBeTruthy();
    expect(screen.getByText(/дело 3 — противоречие/)).toBeTruthy();
    expect(screen.getByText("дело 4 — неизвестный итог")).toBeTruthy();
    expect(screen.queryByText(/дело 5 —/)).toBeNull();
    expect(screen.getByText(/история может быть неполной/i)).toBeTruthy();
    expect(screen.getByText(/не независимое подтверждение результата/i)).toBeTruthy();
    expect(screen.queryByText(/пока вас не было|вы не видели|сделано \d/i)).toBeNull();
  });
  it("обновляет открытый снимок, не помечая исчезнувшие записи прочитанными", () => {
    const { rerender } = render(<RecentHistory runs={[record(1, "ok")]} />);
    const summary = screen.getByText("Записи с отметкой завершения (1)");
    fireEvent.click(summary);
    rerender(<RecentHistory runs={[record(2, "failed")]} />);
    expect(summary.closest("details")?.open).toBe(true);
    expect(screen.getByText("дело 2 — записана ошибка")).toBeTruthy();
    expect(screen.queryByText(/дело 1 —/)).toBeNull();
    expect(screen.getByText(/Список обновляется и может измениться/)).toBeTruthy();
  });
  it("не распознаёт незнакомый префикс как ok или отмену", () => {
    expect(outcomeLabel("ok-but-failed")).toBe("неизвестный итог");
    expect(outcomeLabel("cancel-other")).toBe("неизвестный итог");
    expect(outcomeLabel("stopped")).toContain("причина не указана");
  });
});
