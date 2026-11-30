import { describe, expect, it } from "vitest";
import { fromDeed, notRepeatable, preview, whereButton, type Done } from "./fromOneDeed";

/**
 * Шаг 332: автоматизация создаётся из уже сделанного дела одной кнопкой «каждый день».
 *
 * Человек не программирует расписание: он только что сделал дело руками.
 */

const AT = new Date(2026, 10, 20, 9, 12).getTime(); // 09:12 по местным часам

const deed = (over: Partial<Done> = {}): Done => ({
  what: "уборка загрузок",
  at: AT,
  steps: [{ kind: "delete", target: "загрузки" }],
  completed: true,
  ...over,
});

describe("кнопка берёт дело, а не открывает форму", () => {
  it("время из дела по местным часам, а не «09:00 по умолчанию»", () => {
    const got = fromDeed(deed());
    expect(got.ok).toBe(true);
    expect(got.label).toBe("Каждый день в 09:12");
    expect(got.said).toContain("каждый день в 09:12: уборка загрузок");
    if (!got.ok) throw new Error("дело должно быть пригодным");
    expect(got.minute).toBe(9 * 60 + 12);
    expect(got.what).toBe("уборка загрузок");
  });

  it("незавершённое дело не становится описанием", () => {
    const got = fromDeed(deed({ completed: false }));
    expect(got.ok).toBe(false);
    expect(got.said).toContain("не завершено успешно");
  });

  /** D-045, шаг 158: передаются тот же предмет и та же минута, что показаны. */
  it("не придумывает время или предмет при повреждённой записи", () => {
    expect(fromDeed(deed({ at: NaN })).ok).toBe(false);
    expect(fromDeed(deed({ at: 1e20 })).ok).toBe(false);
    expect(fromDeed(deed({ what: "  " })).ok).toBe(false);
    const got = fromDeed(deed({ what: "  уборка загрузок  " }));
    expect(got.ok).toBe(true);
    if (got.ok) expect(got.what).toBe("уборка загрузок");
  });

  it("дело без шагов повторять нечего", () => {
    expect(fromDeed(deed({ steps: [] })).said).toContain("повторять нечего");
  });

  it("кнопка — после дела, а не в настройках", () => {
    expect(whereButton()).toContain("после выполненного дела");
  });
});

describe("что сломается со временем — сказано сразу", () => {
  it("текст, похожий на путь, не считается сохранённым параметром", () => {
    const got = fromDeed(deed({ steps: [{ kind: "delete", target: "C:\\Temp\\отчёт.pdf" }] }));
    expect(got.warning).toContain("похожа на путь");
    expect(got.warning).toContain("не сохраняется как параметр");
  });

  it("дело без конкретных файлов — без предупреждения", () => {
    expect(fromDeed(deed()).warning).toBeNull();
  });

  it("предупреждение видно до создания", () => {
    const got = preview(fromDeed(deed({ steps: [{ kind: "delete", target: "C:\\Temp\\a.pdf" }] })));
    expect(got.split("\n").length).toBe(3);
  });
});

describe("что показывается до создания — три строки", () => {
  it("когда и что сохраняются, без обещаний про пропуск", () => {
    const lines = preview(fromDeed(deed())).split("\n");
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain("Автоматический запуск пока не подключён");
    expect(lines[1]).toContain("шаги и параметры не сохраняются");
  });

  it("отказ показывается причиной", () => {
    expect(preview(fromDeed(deed({ completed: false })))).toContain("не завершено успешно");
  });
});

describe("не всё повторяется", () => {
  it("отказ предлагает другой триггер, а не пустоту", () => {
    const got = notRepeatable("этих файлов больше нет");
    expect(got).toContain("когда появляется файл");
    expect(got).toContain("отслеживание пока не подключено");
  });
});
