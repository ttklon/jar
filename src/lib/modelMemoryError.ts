/** Контракт ошибки чтения контекста модели, возвращаемой командой ядра. */
export function isModelMemoryError(message: string): boolean {
  return message.startsWith("не удалось прочитать ответы из памяти для модели;");
}
