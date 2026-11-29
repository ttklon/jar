// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Apps } from "./Apps";

/**
 * Шаг 88: экран показывает не только «не прочиталось», но и что сделать.
 *
 * Как было: «Не удалось прочитать реестр действий: EACCES: permission denied» —
 * и всё. Человек читает ошибку ровно затем, чтобы понять, чинить самому или
 * звать кого-то, и ответа не получал. Рядом стоял сырой ответ ядра, который
 * выглядел как продолжение мысли, а был подробностью.
 */

vi.mock("../ipc", () => ({
  isTauri: () => true,
  listProfiles: async () => {
    throw new Error("EACCES: permission denied, open 'profiles.json'");
  },
}));

afterEach(cleanup);

describe("неудачное чтение на экране", () => {
  it("человеку сказано, что сделать, а не только что случилось", async () => {
    render(<Apps />);
    const line = await screen.findByRole("alert");
    expect(line.textContent).toContain("Не удалось получить профили");
    expect(line.textContent).toContain("Что сделать:");
    expect(line.textContent).toContain("Обновить");
  });

  it("подробность не первая: сначала по-русски, потом код", async () => {
    render(<Apps />);
    const line = await screen.findByRole("alert");
    const text = line.textContent ?? "";
    expect(text.indexOf("Что сделать:")).toBeLessThan(text.indexOf("EACCES"));
    expect(text).toContain("подробность");
  });
});
