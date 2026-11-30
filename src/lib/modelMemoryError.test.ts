import { expect, it } from "vitest";
import { isModelMemoryError } from "./modelMemoryError";

it("D-038, шаг 154: различает отказ контекста модели и другие ошибки", () => {
  expect(isModelMemoryError("не удалось прочитать ответы из памяти для модели; вопрос модели не отправлен. Повторите попытку")).toBe(true);
  expect(isModelMemoryError("модель не ответила")).toBe(false);
  expect(isModelMemoryError("движок не запущен")).toBe(false);
});
