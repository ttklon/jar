// @vitest-environment jsdom
import { afterEach, describe, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { auditTail } from "../ipc";
import type { AuditEvent } from "../ipc";
import { Voice } from "./Voice";

/**
 * Шаг 130: «а если сеть выключена» и «а уходило ли уже».
 *
 * Экран печатал список дверей наружу (шаг 167) и молчал о двух вопросах,
 * которые человек задаёт сразу за ним:
 *
 *  * **«а если сеть выключена»** — обе двери открываются только нажатием
 *    «Скачать», поэтому при выключенной сети список обязан быть пустым.
 *    Проверяется тем же списком, а не отдельным обещанием: если однажды
 *    появится дверь без согласия, экран скажет «уйдёт всё равно» и назовёт её;
 *  * **«а уходило ли уже»** — «список пуст» и «ничего не было» разные факты.
 *    Второе нельзя утверждать без проверки, поэтому экран читает журнал:
 *    не прочитался — так и говорит, а не успокаивает.
 */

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

function event(over: Partial<AuditEvent>): AuditEvent {
  return {
    at_ms: Date.UTC(2026, 10, 20),
    kind: "finished",
    subject: "models|скачать|модель разговора",
    risk: "low",
    decision: "allow",
    args_fingerprint: "x",
    outcome: "ok",
    duration_ms: 10,
    ...over,
  } as AuditEvent;
}

afterEach(() => {
  cleanup();
  vi.mocked(auditTail).mockReset();
});

describe("шаг 130: выключенная сеть и «уходило ли»", () => {
  it("при выключенной сети не уйдёт ничего — обе двери под нажатием", async () => {
    vi.mocked(auditTail).mockResolvedValue([]);
    render(<Voice />);
    await waitFor(() =>
      screen.getByText(
        /при выключенной сети наружу не уйдёт ничего: обе двери — только по нажатию «Скачать», и без сети они закрыты/,
      ),
    );
  });

  it("«ничего не было» — по журналу, а не по вере", async () => {
    vi.mocked(auditTail).mockResolvedValue([]);
    render(<Voice />);
    await waitFor(() =>
      screen.getByText(/за это время наружу ничего не уходило: скачиваний не было/),
    );
  });

  it("скачивание названо числом, а не спрятано", async () => {
    vi.mocked(auditTail).mockResolvedValue([event({}), event({})]);
    render(<Voice />);
    await waitFor(() =>
      screen.getByText(/скачиваний было 2: адреса — те, что вы дали ссылкой/),
    );
  });
});
