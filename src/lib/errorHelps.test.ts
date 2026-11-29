import { describe, expect, it } from "vitest";
import { check, checks, failure, hintFor, notDo, readHint, samples, text, type Message } from "./errorHelps";

/**
 * Шаг 484: понятное сообщение об ошибке с «что сделать».
 */

const message = (over: Partial<Message> = {}): Message => ({ code: "x", what: "снимок отчёта старее данных", todo: "запустите `python3 tools/report_snapshot.py --write`", where: "data/report.json", ...over });

describe("три части, и ни одна не пропускается", () => {
  it("нормальное сообщение проходит", () => {
    expect(check(message())).toEqual([]);
  });

  it("«stale» — жаргон", () => {
    expect(check(message({ what: "отчёт stale" })).join()).toContain("жаргон «stale»");
  });

  it("«что-то пошло не так» — не говорит, что случилось", () => {
    expect(check(message({ what: "что-то пошло не так" })).join()).toContain("не говорит, что случилось");
  });

  it("нет «что сделать» и нет «где» — оба замечания", () => {
    const got = check(message({ todo: " ", where: "" })).join();
    expect(got).toContain("не сказано, что сделать");
    expect(got).toContain("не сказано, где смотреть");
  });

  it("три команды в «что сделать» — это больше одного действия", () => {
    const got = check(message({ todo: "запустите `a` и потом `b` и ещё `c`" })).join();
    expect(got).toContain("больше одного действия (команд 3)");
  });
});

describe("как читает человек", () => {
  it("что случилось → что сделать → где", () => {
    const got = text(message());
    const lines = got.split("\n");
    expect(lines[0]).toBe("снимок отчёта старее данных");
    expect(lines[1]).toContain("Что сделать:");
    expect(lines[2]).toContain("Где: data/report.json");
  });

  it("образцы для частых проверок проходят собственную проверку", () => {
    for (const sample of samples()) expect(check(sample)).toEqual([]);
  });

  it("у каждого образца есть код", () => {
    expect(samples().every((sample) => sample.code.length > 3)).toBe(true);
  });
});

describe("чего сообщение не делает", () => {
  it("не «см. лог» и не обвиняет человека", () => {
    const got = notDo().join();
    expect(got).toContain("см. лог");
    expect(got).toContain("не обвиняет человека");
    expect(checks()).toHaveLength(3);
  });
});

/**
 * Шаг 88: неудачное чтение говорит, что сделать, а подробность — в конце.
 *
 * Как было. Экраны показывали «Не удалось прочитать реестр действий:
 * EACCES: permission denied» и на этом заканчивались. Человек читал ошибку ровно
 * затем, чтобы понять, чинить самому или звать кого-то, — и не получал ответа.
 * А сырой ответ ядра стоял вторым, сразу после понятного начала, и выглядел как
 * продолжение мысли.
 */
describe("неудачное чтение: что случилось · что сделать · где подробность", () => {
  it("в строке есть действие, а подробность стоит последней", () => {
    const line = failure({ what: "Не удалось прочитать реестр действий", hint: readHint(), raw: "EACCES: permission denied" });
    expect(line).toContain("Не удалось прочитать реестр действий");
    expect(line).toContain("Что сделать:");
    // Порядок важен: сначала человеку, потом поддержке.
    expect(line.indexOf("Что сделать:")).toBeLessThan(line.indexOf("EACCES"));
  });

  it("пустая подробность не оставляет висящего «· подробность:»", () => {
    const line = failure({ what: "Не удалось получить сценарии", hint: readHint() });
    expect(line).not.toContain("подробность");
    expect(line.endsWith(readHint())).toBe(true);
  });

  it("длинный ответ ядра обрезается: стена на экране — не подробность", () => {
    const line = failure({ what: "Не удалось прочитать журнал", hint: readHint(), raw: "x".repeat(2000) });
    expect(line.length).toBeLessThan(400);
    expect(line).toContain("…");
  });

  it("подсказка не обещает «само пройдёт» и не винит человека", () => {
    const hint = readHint();
    expect(hint).toContain("Обновить");
    expect(hint).not.toMatch(/что-то пошло не так|см\. лог|вы сделали/i);
    // И она проходит собственное правило сообщения.
    expect(check({ code: "read-failed", what: "Не удалось прочитать реестр действий", todo: hint, where: "экран «Приложения»" })).toEqual([]);
  });
});

/**
 * Шаг 94: подсказка — по причине, а не одна на всё.
 *
 * Дефект. Четыре экрана при любой неудаче советовали «нажмите «Обновить»; если не
 * помогло — перезапустите». При «EACCES: permission denied» ни то, ни другое не
 * поможет никогда: человек жмёт кнопку, получает то же самое и делает вывод, что
 * программа сломана, — а ему нужно выбрать другую папку.
 */
describe("подсказка по причине (шаг 94)", () => {
  it("нет прав — не «обновите», а что правда нужно", () => {
    const hint = hintFor("EACCES: permission denied, open 'profiles.json'");
    expect(hint).not.toContain("Обновить");
    expect(hint).toContain("администратора");
  });

  it("нет сети — про подключение, а не про перезапуск программы", () => {
    const hint = hintFor("request failed: ENOTFOUND api.example.com");
    expect(hint).toContain("подключение");
    expect(hint).not.toContain("перезапустите");
  });

  it("нет места — освободить, а не перечитать", () => {
    expect(hintFor("ENOSPC: no space left on device")).toContain("освободите");
  });

  it("причина не опознана — общее действие и честное «причину не узнать»", () => {
    // Выдумывать причину нельзя: «нет сети» на всё подряд учит не читать сообщения.
    const hint = hintFor("непонятно что");
    expect(hint).toBe(readHint());
  });

  it("пустая подробность — тоже общее действие, а не пустая подсказка", () => {
    expect(hintFor("")).toBe(readHint());
  });

  it("подсказка проходит правило сообщения: жаргона нет", () => {
    for (const raw of ["EACCES: permission denied", "ENOTFOUND", "ENOSPC", ""]) {
      const hint = hintFor(raw);
      expect(check({ code: "read-failed", what: "Не удалось прочитать журнал", todo: hint, where: "экран «Журнал»" })).toEqual([]);
    }
  });
});
