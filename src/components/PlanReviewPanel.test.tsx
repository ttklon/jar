// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { acknowledgeStoppedPlan, plansNeedingReview } from "../ipc";
import type { PlanReviewCandidate } from "../ipc";
import { PlanReviewPanel } from "./PlanReviewPanel";

vi.mock("../ipc", () => ({
  isTauri: () => true,
  plansNeedingReview: vi.fn(),
  acknowledgeStoppedPlan: vi.fn(),
}));

const stopped: PlanReviewCandidate = {
  snapshot: "snapshot-one",
  run: { id: 12, kind: "plan", subject: "моя цель", started_ms: 1000, finished_ms: 3000, outcome: "stopped", session: "", steps: [{ position: 1, tool: "test", ok: false, reason: "сбой", evidence: "" }] },
};
const running: PlanReviewCandidate = { snapshot: "snapshot-two", run: { ...stopped.run, id: 13, finished_ms: null, outcome: "running", steps: [] } };

beforeEach(() => { vi.mocked(plansNeedingReview).mockReset(); vi.mocked(acknowledgeStoppedPlan).mockReset(); });
afterEach(cleanup);

async function search() {
  fireEvent.change(screen.getByLabelText("Цель плана для проверки"), { target: { value: "моя цель" } });
  fireEvent.click(screen.getByRole("button", { name: "Найти записи" }));
  await screen.findByText("Запуск 12: моя цель");
}

describe("D-096, шаг 188: решение о повторе", () => {
  it("показывает запись, не разрешает незавершённую и ждёт явной отметки", async () => {
    vi.mocked(plansNeedingReview).mockResolvedValueOnce([stopped, running]).mockResolvedValueOnce([running]);
    vi.mocked(acknowledgeStoppedPlan).mockResolvedValue(undefined);
    render(<PlanReviewPanel />);
    await search();
    expect(screen.getByText(/может ещё работать/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Рассмотреть запись 13" })).toBeNull();
    expect(acknowledgeStoppedPlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Рассмотреть запись 12" }));
    const confirm = screen.getByRole("button", { name: "Разрешить новый запуск для этой записи" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /Я проверил изменения/ }));
    fireEvent.click(confirm);
    await waitFor(() => expect(acknowledgeStoppedPlan).toHaveBeenCalledWith(12, "snapshot-one"));
    expect(await screen.findByText(/Решение записано для этой записи/)).toBeTruthy();
    expect(await screen.findByText("Запуск 13: моя цель")).toBeTruthy();
    expect(vi.mocked(plansNeedingReview)).toHaveBeenCalledTimes(2);
  });

  it("отмена не меняет запись", async () => {
    vi.mocked(plansNeedingReview).mockResolvedValue([stopped]);
    render(<PlanReviewPanel />); await search();
    fireEvent.click(screen.getByRole("button", { name: "Рассмотреть запись 12" }));
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(acknowledgeStoppedPlan).not.toHaveBeenCalled();
  });

  it("при отказе записи не обещает успех и требует перечитывания", async () => {
    vi.mocked(plansNeedingReview).mockResolvedValue([stopped]);
    vi.mocked(acknowledgeStoppedPlan).mockRejectedValue(new Error("снимок изменился"));
    render(<PlanReviewPanel />); await search();
    fireEvent.click(screen.getByRole("button", { name: "Рассмотреть запись 12" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Я проверил изменения/ }));
    fireEvent.click(screen.getByRole("button", { name: "Разрешить новый запуск для этой записи" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("снимок изменился"));
    expect(screen.queryByText(/Решение записано/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Рассмотреть запись 12" })).toBeNull();
  });

  it("отказ чтения не выдаётся за пустой список", async () => {
    vi.mocked(plansNeedingReview).mockRejectedValue(new Error("база недоступна"));
    render(<PlanReviewPanel />);
    fireEvent.change(screen.getByLabelText("Цель плана для проверки"), { target: { value: "моя цель" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти записи" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("база недоступна"));
    expect(screen.queryByText(/Блокирующих записей .* не найдено/)).toBeNull();
  });

  it("при обновлении показывает, что найденные шаги не являются полной картиной", async () => {
    vi.mocked(plansNeedingReview).mockResolvedValue([stopped]);
    render(<PlanReviewPanel />); await search();
    expect(within(screen.getByLabelText("Проверка остановленных планов")).getByText(/История может не содержать параметры/)).toBeTruthy();
  });
});
