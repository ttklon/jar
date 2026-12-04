// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { auditTail } from "../ipc";
import type { AuditEvent } from "../ipc";
import { Voice } from "./Voice";

vi.mock("../ipc", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return { ...real, isTauri: () => true, auditTail: vi.fn() };
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(() => {
  cleanup();
  vi.mocked(auditTail).mockReset();
});

describe("сеть и приватность", () => {
  it.each([
    ["пустой журнал", []],
    ["событие загрузки", [{ subject: "models|скачать|модель разговора", kind: "finished" }] as AuditEvent[]],
  ])("не выдаёт %s за полную историю сети", (_label, events) => {
    vi.mocked(auditTail).mockResolvedValue(events);
    render(<Voice />);
    expect(screen.getByText(/Полного списка всех сетевых соединений этот экран не показывает/)).toBeTruthy();
    expect(screen.queryByText(/наружу ничего не уходило/)).toBeNull();
    expect(screen.queryByText(/обе двери — только по нажатию/)).toBeNull();
    expect(auditTail).not.toHaveBeenCalled();
  });
});
