// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryBackups, humanBytes } from "./MemoryBackups";

/** Проверяем просмотр, предупреждение и отказ от замены базы. */

let backups = [
  { file: "memory-000000000001-v1.db", bytes: 40960, usable: true, problem: "" },
  { file: "memory-000000000002-v2.db", bytes: 2048, usable: false, problem: "копия повреждена" },
];
let loadError: Error | null = null;
const restore = vi.fn(async () => ({ file: "memory-000000000001-v1.db", previous: "replace-a.db", bytes: 40960 }));

vi.mock("../ipc", () => ({
  isTauri: () => true,
}));

vi.mock("../ipc/tauri", () => ({
  memoryBackups: async () => { if (loadError) throw loadError; return backups; },
  memoryRestore: (...args: unknown[]) => restore(...(args as [])),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  loadError = null;
});

describe("резервные копии памяти", () => {
  // D-102, шаг 192: копии видны, но файл не заменяется из приложения.
  it("показывает копии без кнопки восстановления", async () => {
    render(<MemoryBackups />);
    expect(await screen.findByText(/копия повреждена/)).toBeTruthy();
    expect(screen.getByText(/временно отключены/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Вернуть" })).toBeNull();
    expect(restore).not.toHaveBeenCalled();
  });

  it("ошибку IPC не превращает в пустой список", async () => {
    loadError = new Error("чтение недоступно");
    render(<MemoryBackups />);
    expect((await screen.findByRole("alert")).textContent).toContain("чтение недоступно");
    expect(screen.queryByText(/Копии не найдены/)).toBeNull();
  });

  it("когда копий нет — это сказано словами, а не пустотой", async () => {
    backups = [];
    render(<MemoryBackups />);
    expect(await screen.findByText(/Копии не найдены/)).toBeTruthy();
    backups = [];
  });

  it("копия называется временем и возрастом, а не именем файла (шаг 155)", async () => {
    // Дефект: в списке стояло `memory-000000000001-v1.db`, и человек в беде
    // расшифровывал имя в голове, путая UTC с местным временем.
    backups = [
      { file: "memory-20261120-143000-v1.db", bytes: 40960, usable: true, problem: "" },
      { file: "memory-20261118-090000-v1.db", bytes: 20480, usable: true, problem: "" },
    ];
    render(<MemoryBackups />);

    // Время — по-человечески, и возраст рядом: 20.11.2026 14:30 UTC в местном
    // времени — та же дата, поэтому проверяем не конкретные часы, а форму.
    await waitFor(() => expect(screen.getAllByText(/^(сегодня|вчера|\d+ (января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)( \d{4})?), \d{2}:\d{2} · /).length).toBe(2));
    // Возраст словами — «насколько это откатит назад».
    expect(screen.getAllByText(/· (только что|\d+ (минуту|минуты|минут|час|часа|часов|день|дня|дней|месяц|месяца|месяцев|год|года|лет) назад|вчера|возраст неизвестен)/).length).toBeGreaterThan(0);
    // Свежайшая годная названа временем, а не первой строкой.
    expect(screen.getByText(/свежайшая годная: /)).toBeTruthy();
    expect(screen.getByText(/копий: 2, все годны/)).toBeTruthy();
    backups = [
      { file: "memory-000000000001-v1.db", bytes: 40960, usable: true, problem: "" },
      { file: "memory-000000000002-v2.db", bytes: 2048, usable: false, problem: "копия повреждена" },
    ];
  });

  it("размер показывается по-человечески", () => {
    expect(humanBytes(512)).toBe("512 Б");
    expect(humanBytes(2048)).toBe("2 КБ");
    expect(humanBytes(5 * 1024 * 1024)).toBe("5.0 МБ");
  });
});
