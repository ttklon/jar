import { describe, expect, it } from "vitest";
import { lines, notDoes, sources, stateFor, type Screen } from "./whatNowLive";

/**
 * Шаг 427: кнопка «покажи, что ты сейчас делаешь» — ответ из настоящего.
 *
 * Главный риск этой кнопки — не «не работает», а **убедительная ложь**: «шаг 3 из
 * 7» звучит как факт, и проверить его человек не может. Поэтому проверяется не
 * красота строки, а то, что в правило попадают только настоящие числа экрана.
 */

const at = new Date(2026, 10, 20, 9, 12).getTime();
const screen = (over: Partial<Screen> = {}): Screen => ({
  running: true,
  goal: "уборка загрузок",
  total: 4,
  done: 2,
  since: at - 30_000,
  doing: "удаляю старые файлы",
  ...over,
});

describe("дело не идёт — честный ответ, а не пустота", () => {
  it("говорит «жду фразу»", () => {
    expect(lines({ running: false }, at)[0]).toBe("сейчас ничего не делаю: жду вашу фразу");
  });

  it("шагов не выдумывает: в правиле их нет", () => {
    const now = stateFor({ running: false });
    expect(now.total).toBeUndefined();
    expect(now.step).toBeUndefined();
  });
});

describe("дело идёт — где мы и что делаем", () => {
  it("шаг, из скольких и что именно", () => {
    const [where] = lines(screen(), at);
    expect(where).toContain("шаг 3 из 4");
    expect(where).toContain("удаляю старые файлы");
    expect(where).toContain("уборка загрузок");
    expect(where).toContain("30 с");
  });

  it("сколько осталось — второй строкой, а не «скоро»", () => {
    const [, left] = lines(screen(), at);
    expect(left).toBe("осталось 1 шаг");
  });

  it("последний шаг назван последним", () => {
    expect(lines(screen({ done: 3 }), at)[1]).toBe("это последний шаг");
  });
});

describe("чего экран не знает, того не пишет", () => {
  it("плана ещё нет — нет ни шага, ни «из семи»", () => {
    const now = stateFor(screen({ total: undefined, done: undefined }));
    expect(now.total).toBeUndefined();
    expect(now.step).toBeUndefined();
    expect(lines(screen({ total: undefined, done: undefined }), at)[1]).toContain("оценки нет");
  });

  it("отчёта ещё нет — номера шага нет вовсе, а не «шаг 1»", () => {
    // Ядро не присылает событий «шаг выполнен»: ответ приходит целиком, когда
    // дело кончилось. «Шаг 1 из 4» было бы правдой только для первого шага и
    // ложью для остальных трёх, а выглядело бы фактом.
    expect(stateFor(screen({ done: undefined })).step).toBeUndefined();
    const said = lines(screen({ done: undefined }), at).join(" ");
    expect(said).toContain("какой идёт — приложение не сообщает");
  });

  it("отчёт не перескакивает через план", () => {
    // Больше отчётов, чем шагов, — не повод показать «шаг 9 из 4».
    expect(stateFor(screen({ done: 9 })).step).toBe(3);
  });

  it("цели нет — «работаю», а не пустые кавычки", () => {
    const [where] = lines(screen({ goal: undefined }), at);
    expect(where).not.toContain('«undefined»');
    expect(where).not.toContain("«»");
  });
});

describe("кнопка только читает", () => {
  it("источники — настоящие, поимённо", () => {
    expect(sources()).toContain("флаг запуска: дело идёт или нет");
    expect(notDoes().join(" ")).toContain("не останавливает");
    expect(notDoes().join(" ")).toContain("не спрашивает модель");
  });
});
