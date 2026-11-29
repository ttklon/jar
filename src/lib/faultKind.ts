/**
 * Шаг 436: ошибки модели отличаются от ошибок политики в отчётах.
 *
 * В отчёте «12 отказов» — это число без смысла, пока не сказано, **каких**. Две
 * группы отказов требуют разного:
 *
 *  * **модель** (таймаут, битый ответ, движок не запущен) — наша проблема. Её
 *    лечат обновлением, повтором, памятью машины. Человеку делать нечего;
 *  * **политика** (опасное без подтверждения, гость без прав, лимит частоты) —
 *    **работает как задумано**. Это не дефект, и «исправлять» тут нечего;
 *  * и третья, которую путают с обеими: **фраза не разобрана** — тут виноваты
 *    оба, и лечится это примером, а не обновлением.
 *
 * Смешать их значит: считать нормальный отказ дефектом («у нас 50 ошибок!»),
 * звать поддержку из-за политики и чинить политикой сломанный движок.
 */

/** Что произошло. */
export type Fault =
  | "timeout"
  | "broken"
  | "engineDown"
  | "refusedDangerous"
  | "guestRights"
  | "rateLimit"
  | "unclear"
  | "secret";

/**
 * Группа.
 *
 * `работает` — третий вариант, а не «ошибка»: отказ политикой — это нормальное
 * поведение, и в отчёте оно должно стоять отдельно.
 */
export function kind(fault: Fault): "модель" | "политика" | "человек" {
  switch (fault) {
    case "timeout":
    case "broken":
    case "engineDown":
      return "модель";
    case "refusedDangerous":
    case "guestRights":
    case "rateLimit":
    case "secret":
      return "политика";
    case "unclear":
      return "человек";
  }
}

/**
 * Считать отказы по группам.
 *
 * «Работает как задумано» — отдельное число, и оно **не** входит в «ошибки».
 */
export function report(faults: readonly Fault[]): {
  model: number;
  policy: number;
  wording: number;
  said: string;
} {
  const model = faults.filter((fault) => kind(fault) === "модель").length;
  const policy = faults.filter((fault) => kind(fault) === "политика").length;
  const wording = faults.filter((fault) => kind(fault) === "человек").length;

  const parts: string[] = [];
  if (model > 0) parts.push(`${model} ${plural(model, "сбой", "сбоя", "сбоев")} модели — наша ошибка`);
  if (policy > 0) parts.push(`${policy} ${plural(policy, "отказ", "отказа", "отказов")} политикой — так и задумано`);
  if (wording > 0) parts.push(`${wording} ${plural(wording, "фраза", "фразы", "фраз")} не разобрана`);

  return { model, policy, wording, said: parts.length === 0 ? "отказов не было" : parts.join("; ") };
}

/**
 * Что делать с каждой группой.
 *
 * Разные адресаты — вот и весь смысл разделения.
 */
export function next(group: "модель" | "политика" | "человек"): string {
  const words = {
    модель: "обновить программу или повторить: поддержке нужен отчёт, человеку делать нечего",
    политика: "ничего: отказ был решением, а не сбоем. Если решение не нравится — менять разрешения, а не «чинить»",
    человек: "показать пример фразы: это не ошибка, а другой язык",
  };
  return words[group];
}

/**
 * Строка отчёта.
 *
 * Одна строка на группу, и группа названа первым словом: «политикой 3 — так и
 * задумано».
 */
export function byGroup(faults: readonly Fault[]): { group: "модель" | "политика" | "человек"; count: number; line: string }[] {
  const groups: ("модель" | "политика" | "человек")[] = ["модель", "политика", "человек"];
  return groups
    .map((group) => {
      const count = faults.filter((fault) => kind(fault) === group).length;
      return { group, count, line: `${group}: ${count}` };
    })
    .filter((row) => row.count > 0);
}

/**
 * Что нельзя делать с группами.
 *
 * Три соблазна, и все — из разряда «починить политикой сломанное».
 */
export function neverMix(): string[] {
  return [
    "не считать отказ политикой ошибкой: «50 ошибок» из них 45 — нормальные отказы",
    "не чинить сбои модели изменением разрешений: причина не в правах",
    "не объяснять «не разобрал фразу» словом «ошибка»: это язык, а не сбой",
  ];
}

/** Склонение по числу. */
function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/**
 * Вид отказа по причине из журнала — чтобы «12 отказов» стало числом с именем.
 *
 * Зачем (шаг 89). Журнал умел складывать ошибки по причинам и показывал «нет
 * сети — 7 раз, последний в 14:32». Чего он не говорил: **каких** это отказов и
 * что с ними делать. Семь отказов политикой — это не семь ошибок, а нормальная
 * работа защиты; человек же читает «7 отказов» как «программа ломается семь
 * раз». И наоборот: один сбой модели и один отказ политикой в сумме дают
 * «2 ошибки», хотя одному нужен отчёт, а другому — ничего.
 *
 * Поэтому причина журнала переводится в `Fault`, а `Fault` — в группу с
 * адресатом. Причина, которую узнать нельзя, **не выбрасывается**: она
 * остаётся человеку как есть и называется «не разобрана» — это третий
 * адресат, а не сбой.
 */
export function byReason(reason: string): Fault {
  const text = reason.toLowerCase();
  // Порядок важен: «не хватает прав» у гостя — это решение политики, а не
  // сбой модели, хотя текст одинаковый. Политика проверяется раньше.
  if (/прав|доступ|permission/.test(text)) return "guestRights";
  if (/занят|locked|busy/.test(text)) return "refusedDangerous";
  if (/лимит|rate/.test(text)) return "rateLimit";
  if (/секрет|secret|приватн/.test(text)) return "secret";
  if (/движок|engine|модел|model|gguf/.test(text)) return "engineDown";
  if (/таймаут|timeout|дождались/.test(text)) return "timeout";
  if (/сет|network|dns/.test(text)) return "timeout";
  if (/скач|download|хеш|hash/.test(text)) return "broken";
  if (/друг|не разобр/.test(text)) return "unclear";
  return "broken";
}

/**
 * Разрез журнала: сколько отказов каждой группы и кому это адресовано.
 *
 * Возвращает и общее число «ошибок», из которого нормальные отказы политикой
 * **вычтены**: сложить их в одну сумму значит испугать человека тем, что
 * работает как задумано.
 */
export function journalSaid(groups: readonly { reason: string; times: number }[]): {
  model: number;
  policy: number;
  wording: number;
  /** Строки «модель: 3 — поддержке, человеку делать нечего». По одной на группу. */
  lines: string[];
  /** Что сказать человеку одной строкой. */
  said: string;
} {
  const counts = { модель: 0, политика: 0, человек: 0 };
  const per: Record<string, number> = {};
  for (const group of groups) {
    const fault = byReason(group.reason);
    const where = kind(fault);
    counts[where] += group.times;
    const label = reasonWords(group.reason);
    per[label] = (per[label] ?? 0) + group.times;
  }

  const lines = (Object.keys(counts) as ("модель" | "политика" | "человек")[])
    .filter((group) => counts[group] > 0)
    .map((group) => `${group}: ${counts[group]} — ${next(group)}`);

  const named = Object.entries(per)
    .sort((a, b) => b[1] - a[1])
    .map(([label, times]) => `${label}: ${times}`)
    .join("; ");

  const said =
    groups.length === 0
      ? "отказов не было"
      : counts.политика > 0 && counts.модель === 0
        ? `отказов ${counts.политика}: все — решение защиты, а не сбои. ${named}`
        : counts.модель > 0
          ? `сбоев ${counts.модель}, отказов политикой ${counts.политика}: ${named}`
          : `фраз не разобрано ${counts.человек}: ${named}`;

  return { model: counts.модель, policy: counts.политика, wording: counts.человек, lines, said };
}

/**
 * Причина журнала словами про группу — «нет сети — сбой модели».
 *
 * Не «нет сети (1)»: рядом с причиной должно стоять, кому это адресовано, иначе
 * человек всё равно не знает, идти ли ему в поддержку.
 */
export function reasonWords(reason: string): string {
  const fault = byReason(reason);
  return `${reason} (${faultWords(fault)})`;
}

/** Вид отказа по-русски: «сбой модели», «отказ защиты», «фраза не разобрана». */
export function faultWords(fault: Fault): string {
  const group = kind(fault);
  if (group === "модель") return "сбой модели";
  if (group === "политика") return "отказ защиты";
  return "фраза не разобрана";
}
