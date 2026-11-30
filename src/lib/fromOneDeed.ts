/** Подготовка описания расписания из записи о выполненном деле. */

export interface Done {
  /** Название из журнала, не сохранённый план или параметры. */
  readonly what: string;
  /** Время начала в миллисекундах. */
  readonly at: number;
  readonly steps: readonly { readonly kind: string; readonly target: string }[];
  /** Запуск завершён успешно, и все записанные шаги успешны. Это не подтверждение человека. */
  readonly completed: boolean;
}

/** Значения для сохранения и для показа строятся один раз из одной записи. */
export type Made =
  | { readonly ok: false; readonly label: string; readonly said: string; readonly warning: null }
  | { readonly ok: true; readonly label: string; readonly said: string; readonly warning: string | null; readonly what: string; readonly minute: number };

export function fromDeed(deed: Done): Made {
  if (!deed.completed) {
    return { ok: false, label: "", said: "дело не завершено успешно: описание расписания не создаётся", warning: null };
  }
  if (deed.steps.length === 0) {
    return { ok: false, label: "", said: "в деле не было шагов — повторять нечего", warning: null };
  }
  const what = deed.what.trim();
  if (what === "") {
    return { ok: false, label: "", said: "в записи не названо дело: описание расписания не создаётся", warning: null };
  }
  const date = new Date(deed.at);
  if (!Number.isFinite(deed.at) || !Number.isFinite(date.getTime())) {
    return { ok: false, label: "", said: "время начала дела неизвестно: описание расписания не создаётся", warning: null };
  }

  // Храним ту же локальную минуту, что показываем; запуск по расписанию пока не подключён.
  const minute = date.getHours() * 60 + date.getMinutes();
  const clock = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  const concrete = deed.steps.find((step) => /[\\/]/.test(step.target) || /\.\w{2,4}$/.test(step.target));
  const warning = concrete
    ? `запись шага похожа на путь (${concrete.target}); она не сохраняется как параметр расписания`
    : null;
  return {
    ok: true,
    label: `Каждый день в ${clock}`,
    said: `каждый день в ${clock}: ${what}`,
    warning,
    what,
    minute,
  };
}

/** Честный предпросмотр: настройки пока не исполняют и не сохраняют план. */
export function preview(made: Made): string {
  if (!made.ok) return made.said;
  const lines = [made.said, "Сохраняются только название и время; шаги и параметры не сохраняются. Автоматический запуск пока не подключён."];
  if (made.warning) lines.push(made.warning);
  return lines.join("\n");
}

export function whereButton(): string {
  return "после выполненного дела можно сохранить описание расписания на основе записи";
}

export function notRepeatable(reason: string): string {
  return `это дело нельзя повторять каждый день: ${reason}. Можно сохранить описание правила «когда появляется файл», но отслеживание пока не подключено`;
}
