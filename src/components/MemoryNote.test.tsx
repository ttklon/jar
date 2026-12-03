// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryNote } from "./MemoryNote";
import { t } from "../i18n/ru";

/**
 * Предупреждение о базе памяти.
 *
 * Повреждённая база раньше выглядела как «память просто пустая»: приложение
 * молча переезжало на временную. Здесь проверяется, что человек видит причину —
 * и что карточки нет, когда всё хорошо (постоянное «в порядке» приучает не
 * читать предупреждения).
 */

const mocks = vi.hoisted(() => ({
  note: null as string | null,
  tauri: true,
  repair: null as (() => Promise<string>) | null,
  repairs: 0,
  repairAllowed: true as boolean | undefined,
}));

vi.mock("../ipc", () => ({
  isTauri: () => mocks.tauri,
}));

vi.mock("../ipc/tauri", () => ({
  // Неполный мок роняет чужие тесты: карточка теперь знает и repairMemory.
  repairMemory: async () => {
    mocks.repairs += 1;
    if (mocks.repair) return mocks.repair();
    return "";
  },
  appStatus: async () => ({
    version: "0.1.0",
    actions: 1,
    domains: 1,
    data_loaded: true,
    log_file: "",
    audit_file: "",
    tools: 0,
    flows: 0,
    profiles: 0,
    memory_note: mocks.note,
    memory_repair_allowed: mocks.repairAllowed,
  }),
}));

afterEach(() => {
  cleanup();
  mocks.note = null;
  mocks.tauri = true;
  mocks.repair = null;
  mocks.repairs = 0;
  mocks.repairAllowed = true;
});

describe("карточка «база памяти не открылась»", () => {
  it("показывает причину, когда база повреждена", async () => {
    mocks.note = "база не открылась (база повреждена: disk image is malformed). Работаю на временной";
    render(<MemoryNote />);

    const card = await screen.findByText("База памяти не открылась");
    expect(card).toBeTruthy();
    // Человек видит, почему память пуста, а не догадывается.
    expect(screen.getByText(/повреждена/)).toBeTruthy();
  });

  it("молчит, когда всё хорошо", async () => {
    render(<MemoryNote />);
    // Даём промису разрешиться.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("База памяти не открылась")).toBeNull();
  });

  it("в браузере карточки нет: там ядра и базы нет", async () => {
    mocks.tauri = false;
    mocks.note = "какая-то ошибка";
    render(<MemoryNote />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("База памяти не открылась")).toBeNull();
  });

  // D-102, шаг 192: даже устаревший ответ IPC не включает опасную кнопку.
  it.each([true, false, undefined])("не предлагает замену памяти при разрешении %s", async (allowed) => {
    mocks.note = "база недоступна";
    mocks.repairAllowed = allowed;
    render(<MemoryNote />);
    expect(await screen.findByText(/Восстановление и пересоздание базы/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.settingsMemoryFix })).toBeNull();
    expect(mocks.repairs).toBe(0);
  });
});
