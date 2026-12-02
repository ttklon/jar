/** Читает отметки первого запуска; они не доказывают, что человек видел экран
 * или что функции работали. Ошибку чтения и неизвестное значение нельзя
 * считать ни наличием, ни отсутствием отметки. */

import { ASKED_KEY, NAME_KEY } from "./person";
import { MIC_EXPLAINED_KEY, WELCOME_KEY, availableStorage, type StorageLike } from "./firstRun";

/** Что проверяем. Список закрыт: это про первый запуск, а не про всё приложение. */
export type FirstRunStep = "welcome" | "mic" | "name";

export type StepState = "done" | "not-done" | "unknown";

export interface StepVerdict {
  step: FirstRunStep;
  state: StepState;
  /** Что это значит и что делать. Пусто для `done`: хвалить нечего. */
  advice: string;
}

/**
 * Считать три отметки. `done` означает только значение «1», `not-done` —
 * отсутствие ключа, `unknown` — ошибка или неизвестное значение. Отметка
 * имени отделена от самого имени: пустой ответ допустим.
 */
export function checkFirstRun(storage: StorageLike | null = availableStorage()): StepVerdict[] {
  const verdict = (step: FirstRunStep, key: string, advice: string): StepVerdict => {
    if (!storage) return { step, state: "unknown", advice: "Хранилище недоступно; проверить отметку не удалось." };
    try {
      const value = storage.getItem(key);
      if (value === "1") return { step, state: "done", advice: "" };
      if (value === null) return { step, state: "not-done", advice };
      return { step, state: "unknown", advice: "Значение отметки не распознано; состояние неизвестно." };
    } catch {
      return { step, state: "unknown", advice: "Не удалось прочитать отметку; состояние неизвестно." };
    }
  };

  return [
    verdict(
      "welcome",
      WELCOME_KEY,
      "Отметка знакомства не найдена; это не говорит, что человек видел или не видел экран.",
    ),
    verdict(
      "mic",
      MIC_EXPLAINED_KEY,
      "Отметка объяснения про микрофон не найдена; это не подтверждает состояние микрофона.",
    ),
    // Отметка ответа не подтверждает, что человек видел вопрос.
    verdict(
      "name",
      ASKED_KEY,
      "Отметка ответа про имя не найдена; это не подтверждает, задавался ли вопрос.",
    ),
  ];
}

/** Отметки, которые не удалось подтвердить (включая неизвестные). */
export function pendingSteps(verdicts: StepVerdict[]): FirstRunStep[] {
  return verdicts.filter((item) => item.state !== "done").map((item) => item.step);
}

/**
 * Сводка считанных отметок, не проверка выполнения или пользовательского опыта.
 */
export function summarizeFirstRun(verdicts: StepVerdict[]): { done: number; total: number; missing: StepVerdict[] } {
  const missing = verdicts.filter((item) => item.state !== "done");
  return { done: verdicts.length - missing.length, total: verdicts.length, missing };
}

/** Есть ли имя. Отдельно нужно экрану, чтобы обращаться по-человечески. */
export function named(storage: StorageLike | null = availableStorage()): boolean {
  if (!storage) return false;
  try {
    const value = storage.getItem(NAME_KEY);
    return value !== null && value !== "";
  } catch {
    return false;
  }
}
