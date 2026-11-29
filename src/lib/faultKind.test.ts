import { describe, expect, it } from "vitest";
import { byGroup, byReason, journalSaid, kind, neverMix, next, reasonWords, report } from "./faultKind";

/**
 * Шаг 436: ошибки модели отличаются от ошибок политики в отчётах.
 */

describe("три группы, и у каждой свой адресат", () => {
  it("сбои модели", () => {
    expect([kind("timeout"), kind("broken"), kind("engineDown")]).toEqual(["модель", "модель", "модель"]);
  });

  it("политика — это нормальное поведение, а не ошибка", () => {
    expect([kind("refusedDangerous"), kind("guestRights"), kind("rateLimit"), kind("secret")]).toEqual([
      "политика", "политика", "политика", "политика",
    ]);
  });

  it("фраза не разобрана — третья группа", () => {
    expect(kind("unclear")).toBe("человек");
  });

  it("политику «не чинят», а меняют разрешения", () => {
    expect(next("политика")).toContain("менять разрешения");
  });

  it("сбой модели — поддержке, человеку делать нечего", () => {
    expect(next("модель")).toContain("человеку делать нечего");
  });
});

describe("отчёт считает группами", () => {
  it("сбои модели и отказы политикой — раздельно", () => {
    const got = report(["timeout", "broken", "rateLimit", "guestRights", "unclear"]);
    expect([got.model, got.policy, got.wording]).toEqual([2, 2, 1]);
    expect(got.said).toContain("2 сбоя модели — наша ошибка");
    expect(got.said).toContain("2 отказа политикой — так и задумано");
    expect(got.said).toContain("1 фраза не разобрана");
  });

  it("только политика — ни слова об ошибках", () => {
    const got = report(["rateLimit", "refusedDangerous"]);
    expect(got.model).toBe(0);
    expect(got.said).not.toContain("сбоя");
  });

  it("ничего не было — так и сказано", () => {
    expect(report([]).said).toBe("отказов не было");
  });

  it("по группам — только непустые строки", () => {
    expect(byGroup(["timeout", "unclear"]).map((r) => r.group)).toEqual(["модель", "человек"]);
  });
});

describe("чего нельзя делать с группами", () => {
  it("три запрета, первый — «50 ошибок»", () => {
    const got = neverMix().join();
    expect(got).toContain("50 ошибок");
    expect(got).toContain("это язык, а не сбой");
  });
});

/**
 * Шаг 89: «12 отказов» — число без смысла, пока не сказано, каких.
 *
 * Семь отказов политикой — не семь ошибок, а нормальная работа защиты. Один сбой
 * модели и один отказ политикой в сумме дают «2 ошибки», хотя одному нужен
 * отчёт, а другому — ничего.
 */
describe("журнал: отказы названы по группам, а не сложены в одно число", () => {
  it("отказы защиты не считаются сбоями", () => {
    const got = journalSaid([{ reason: "не хватает прав", times: 2 }]);
    expect(got.model).toBe(0);
    expect(got.policy).toBe(2);
    expect(got.said).toContain("все — решение защиты, а не сбои");
  });

  it("сбой модели и отказ защиты стоят отдельно, а не «2 ошибки»", () => {
    const got = journalSaid([
      { reason: "нет сети", times: 1 },
      { reason: "не хватает прав", times: 1 },
    ]);
    expect(got.model).toBe(1);
    expect(got.policy).toBe(1);
    expect(got.said).toContain("сбоев 1");
    expect(got.said).toContain("отказов политикой 1");
  });

  it("у каждой группы назван адресат, а не только число", () => {
    const got = journalSaid([{ reason: "нет сети", times: 3 }, { reason: "не хватает прав", times: 1 }]);
    const model = got.lines.find((line) => line.startsWith("модель:"));
    const policy = got.lines.find((line) => line.startsWith("политика:"));
    expect(model).toContain("3");
    expect(model).toContain("человеку делать нечего");
    expect(policy).toContain("менять разрешения");
  });

  it("непонятная причина не выбрасывается: она остаётся человеку как есть", () => {
    const got = journalSaid([{ reason: "другое", times: 1 }]);
    expect(got.said).toContain("другое");
    expect(got.said).toContain("фраз не разобрано");
  });

  it("пустой журнал — «отказов не было», а не «0»", () => {
    expect(journalSaid([]).said).toBe("отказов не было");
  });

  it("рядом с причиной стоит, кому она адресована", () => {
    expect(reasonWords("нет сети")).toBe("нет сети (сбой модели)");
    expect(reasonWords("не хватает прав")).toBe("не хватает прав (отказ защиты)");
    expect(reasonWords("другое")).toBe("другое (фраза не разобрана)");
  });

  it("гость без прав — политика, а не сломанный движок", () => {
    // Один и тот же текст «нет доступа» у гостя и у упавшего движка значил бы
    // одно и то же — и человек шёл бы чинить права вместо движка.
    expect(kind(byReason("не хватает прав"))).toBe("политика");
    expect(kind(byReason("движок не запустился"))).toBe("модель");
  });
});
