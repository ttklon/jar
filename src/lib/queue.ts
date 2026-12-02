import type { PlanCheck } from "../ipc";

/**
 * Очередь дел: несколько задач подряд, пока человек не скажет «стоп».
 *
 * Зачем. Просить по одному делу — это разговор; просить десять — это работа. Человек
 * говорит «я ушёл, сделай вот это, это и это», и помощник идёт по списку сам. Но идти
 * самому — не значит идти без правил, поэтому правила здесь записаны и проверяются:
 *
 *  * **бюджет машины решает, сколько идти сразу.** Не очередь решает, а `machine.rs`:
 *    очередь только спрашивает;
 *  * **человек вернулся — новые дела не начинаются.** Текущее доводится до конца, а
 *    следующее ждёт: мешать человеку за его же компьютером — не усердие;
 *  * **что нельзя без человека, то не делается без человека.** План, которому нужно
 *    подтверждение или ответ, помечается «нужно ваше слово» и очередь идёт дальше —
 *    молча исполнять такое было бы подлогом;
 *  * **«стоп» останавливает всё, что ещё не начато.** Начатое доводится до шага, где
 *    его можно бросить, и об этом говорится.
 *
 * Здесь нет ни одного запуска: модуль решает, что делать дальше, а делает вызывающий.
 * Так его можно проверить без машины и без окон — и так видно, что решает он, а не
 * случайность.
 */

/** Что сейчас с делом. */
export type QueueState = "waiting" | "running" | "done" | "failed" | "held" | "stopped";

/**
 * Шаги, которые трогают чужое окно: нажатие и ввод.
 *
 * Зачем этот список здесь. Два дела, которые одновременно нажимают в одном окне, — это
 * не скорость, а гонка: одно нажмёт «Удалить», пока второе ищет «Сохранить». Поэтому
 * экранных дел одновременно ведётся не больше одного, а остальные ждут честно.
 */
export const SCREEN_STEPS: ReadonlySet<string> = new Set([
  "apps-windows|нажать|кнопку",
  "apps-windows|ввести|текст",
]);

/** Одно дело в очереди. */
export interface QueueItem {
  /** Устойчивый номер: по нему находятся обновления, даже если очередь пересобрали. */
  id: string;
  /** Что человек сказал. Ровно его слова, без пересказа. */
  goal: string;
  state: QueueState;
  /** Что случилось или чего ждём — одной строкой. Пусто, пока нечего сказать. */
  note: string;
  /**
   * Трогает ли дело чужое окно. `undefined` — ещё не знаем, план не собран.
   * Знание появляется после плана, а не из догадки по словам.
   */
  touchesScreen?: boolean;
  /**
   * Нужен ли делу движок (шаг 137). `undefined` — план не собран, ещё не знаем.
   *
   * Движок один на машину: два дела на нём идут медленнее, чем по очереди.
   */
  needsEngine?: boolean;
  /**
   * Чья это цель — слова человека, которые он разложил на дела.
   *
   * Пусто у одиночного дела: одно дело — не цель, продолжать у него нечего. Цель
   * появляется только там, где человек сам сказал «это несколько работ».
   */
  origin?: string;
  /**
   * Номер из старого отчёта. Это подсказка для проверки, а не разрешение
   * автоматически пропустить шаги нового плана.
   *
   * Зачем это в деле, а не в отчёте о запуске. Отчёт живёт до следующего
   * перезапуска окна, а дело — дольше. Без числа в самом деле продолжение после
   * закрытия окна невозможно: остаётся только «начать заново», а это значит
   * второй раз создать папку или второй раз удалить файл.
   */
  resumeAt?: number;
}

/** Сколько сейчас можно — ответ машины, а не мнение очереди. */
export interface QueueBudget {
  /** Сколько дел можно вести одновременно. Ноль — новое не начинать. */
  parallel: number;
  /** Можно ли вообще начинать новое. */
  mayStart: boolean;
  /** Человек отошёл: только тогда очередь идёт сама. */
  away: boolean;
}

/**
 * Сколько готовых дел очередь помнит.
 *
 * Зачем предел. Готовое дело остаётся в списке, чтобы отчёт о нём было где прочитать,
 * и это правильно. Неправильно — что их число не ограничено: «работать без меня»
 * придумывает дела по кругу, и за долгую смену список рос бы без конца. Растёт при
 * этом не только он сам: каждое новое дело заново тащит за собой все прежние —
 * в память, в `localStorage` и в вопрос модели про продолжение (там склеивается
 * летопись цели по всем её делам). Полсотни готовых хватает, чтобы помнить, что
 * было сделано сегодня; больше — уже не отчёт, а балласт.
 */
export const MAX_ITEMS = 50;

/**
 * Убрать лишнее, оставив последние `keep`.
 *
 * Убираются только готовые: дело в работе и ждущее своей очереди — не балласт, их
 * число ограничивает бюджет машины, а не этот предел. Если готовых меньше, чем
 * `keep`, ничего не меняется — порядок дел сохраняется.
 */
export function trim(items: readonly QueueItem[], keep = MAX_ITEMS): QueueItem[] {
  if (items.length <= keep) return items as QueueItem[];
  const finished = (item: QueueItem) => item.state === "done" || item.state === "failed";
  const ready = items.filter(finished).length;
  if (ready <= keep) return items as QueueItem[];
  // Сколько готовых ещё можно оставить: те, что уже готовы, минус лишние.
  let toDrop = ready - keep;
  const kept: QueueItem[] = [];
  for (const item of items) {
    if (toDrop > 0 && finished(item)) {
      toDrop -= 1;
      continue;
    }
    kept.push(item);
  }
  // Порядок тот же, что был: уборка не переставляет дела.
  return kept;
}

/**
 * Добавить дело в конец. Пустое — не дело, и в очередь не попадает.
 *
 * `origin` передаётся только для дел из разложения: без него у дела нет цели, а значит
 * и продолжения — очередь не придумывает, что человек «наверное, хотел ещё».
 */
export function add(
  items: readonly QueueItem[],
  goal: string,
  id: string,
  origin?: string,
): QueueItem[] {
  const text = goal.trim();
  if (text.length === 0) return [...items];
  const source = origin?.trim();
  // Уборка здесь, а не где-то в экране: новое дело — единственный способ, которым
  // очередь растёт, и единственное место, где балласт может появиться.
  return trim([
    ...items,
    { id, goal: text, state: "waiting", note: "", ...(source ? { origin: source } : {}) },
  ]);
}

/** Поставить состояние делу по номеру. Номер не найден — очередь не меняется. */
export function setState(
  items: readonly QueueItem[],
  id: string,
  state: QueueState,
  note: string,
): QueueItem[] {
  // Уборка и здесь: дело становится готовым именно тут, и именно тут летопись
  // прибавляется. В `add` её недостаточно — новое дело приходит ещё ждущим, и
  // предел переступался бы на единицу на каждом круге.
  return trim(items.map((item) => (item.id === id ? { ...item, state, note } : item)));
}

/**
 * Запомнить номер шага из старого отчёта для проверки человеком.
 *
 * Зачем отдельной функцией. Точка продолжения — это знание из отчёта о запуске,
 * а не вывод из слов человека, и ошибка здесь дорога: продолжить с начала значит
 * второй раз создать папку или второй раз удалить файл. Поэтому правило простое и
 * проверяемое: `null` и мусор означают «точки нет» и стирают прежнюю — иначе дело
 * однажды продолжит с шага, который к нему уже не относится.
 */
export function setResumeAt(
  items: readonly QueueItem[],
  id: string,
  at: number | null | undefined,
): QueueItem[] {
  return items.map((item) => {
    if (item.id !== id) return item;
    if (typeof at !== "number" || !Number.isInteger(at) || at <= 1) {
      // Шаг 1 — это и есть начало: хранить его незачем, а путать с «продолжаю» нельзя.
      const { resumeAt: _drop, ...rest } = item;
      return rest;
    }
    return { ...item, resumeAt: at };
  });
}

/**
 * Трогает ли этот план чужое окно. Смотрим на шаги, а не на слова человека: «нажми
 * сохранить» может оказаться планом из одного чтения, и наоборот.
 */
export function usesScreen(check: PlanCheck | null): boolean {
  const steps = check?.plan?.steps ?? [];
  return steps.some((step) => SCREEN_STEPS.has(step.registry));
}

/**
 * Нужен ли делу движок (шаг 137).
 *
 * Один движок на машину: модель, распознавание и разбор фразы делят его, и два дела на
 * нём идут **медленнее**, чем по очереди. А «убавить громкость» и «проверить место»
 * движок не делят вовсе — и ждать друг друга им незачем, иначе очередь ради очереди
 * замедляет.
 *
 * Ответ — по факту, а не по словам: дело без движка то, **все** шаги которого уже есть
 * в плане (план собран без модели); если хоть один шаг пришлось придумывать — движок
 * нужен.
 */
export function usesEngine(check: PlanCheck | null): boolean {
  const steps = check?.plan?.steps ?? [];
  // Плана нет — знать нечего; считаем, что движок нужен: осторожность дешевле гонки.
  if (steps.length === 0) return true;
  // План пришёл от модели (`source === "model"`) — движок уже участвовал.
  return check?.plan?.source === "model";
}

/** Что можно начать прямо сейчас: список индексов и причина, если ничего. */
export interface Started {
  /** Индексы дел, которые можно запускать одновременно. */
  indices: number[];
  /** Почему их столько: без причины «почему стоит» неотличимо от «почему сломалось». */
  reason: string;
}

/**
 * Сколько дел начать прямо сейчас.
 *
 * Границ три, и все три надо назвать, а не молча взять минимум:
 *
 *  * **бюджет машины** — сколько дел она выдержит; это решает `machine.rs`, не очередь;
 *  * **потолок в час** — общий счёт на всю очередь, а не на каждую цель свой: иначе
 *    «работай, пока не скажу стоп» превращалось бы в «раздели просьбу на десять целей и
 *    получишь десять потолков». Счёт один, и широкий заход его не обходит;
 *  * **экран** — нажимать в двух окнах одновременно нельзя, поэтому экранных дел
 *    одновременно не больше одного.
 *
 * Остальные ждут, и очередь говорит, чего именно она ждёт.
 */
export function pick(
  items: readonly QueueItem[],
  budget: QueueBudget,
  log: HourLog,
  now: number,
): Started {
  if (!budget.mayStart) {
    return {
      indices: [],
      reason: "машина просит не начинать: памяти на исходе — жду, а не толкаюсь",
    };
  }

  if (!budget.away) {
    return {
      indices: [],
      reason: "человек за машиной — новые дела не начинаю, чтобы не мешать",
    };
  }

  const running = items.filter((item) => item.state === "running");
  const parallel = Math.max(0, budget.parallel);

  // Потолок в час — общий на всю очередь: он не делится по целям и не растёт от того,
  // что дел много. Считаются начатые дела, поэтому и спрашиваем до начала.
  const left = hourLeft(log, now);
  if (left === 0) {
    return {
      indices: [],
      reason: `потолок ${DEEDS_PER_HOUR} дел в час выбран: следующее дело — в новый час, а не «ещё одно»`,
    };
  }

  const allowed = Math.min(parallel, left);
  const slots = allowed - running.length;
  if (slots <= 0) {
    return {
      indices: [],
      reason:
        parallel === 0
          ? "сейчас нельзя ничего: так решила машина"
          : left < parallel
            ? `потолок ${DEEDS_PER_HOUR} дел в час: осталось ${left}, и они уже заняты — больше не начинаю`
            : `уже идёт ${running.length} из ${parallel} — больше бюджет машины не разрешает`,
    };
  }

  const waiting = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.state === "waiting");

  if (waiting.length === 0) {
    return { indices: [], reason: "начинать нечего: в очереди пусто" };
  }

  let screenBusy = running.some((item) => item.touchesScreen === true);
  // Шаг 137: движок один. Считаем занятым, только если он действительно занят:
  // «убавить громкость» и «проверить место» его не делят и не должны ждать.
  let engineBusy = running.some((item) => item.needsEngine !== false);
  const indices: number[] = [];
  let heldByScreen = 0;
  let heldByEngine = 0;

  for (const { item, index } of waiting) {
    if (indices.length >= slots) break;

    if (item.touchesScreen === true) {
      if (screenBusy) {
        heldByScreen += 1;
        continue;
      }
      screenBusy = true;
    }

    // Дело, которому нужен движок, ждёт, пока он занят: вместе оба медленнее.
    if (item.needsEngine !== false) {
      if (engineBusy) {
        heldByEngine += 1;
        continue;
      }
      engineBusy = true;
    }

    indices.push(index);
  }

  if (indices.length === 0) {
    return {
      indices,
      reason:
        heldByEngine > 0 && heldByScreen === 0
          ? "ждут движка: он один, и второе дело на нём было бы медленнее, чем по очереди"
          : heldByScreen > 0
            ? "ждут экрана: другое дело уже работает с окном, одновременно туда нельзя"
            : "начинать нечего: всё ждёт",
    };
  }

  // Причина называет ту границу, которая сработала: «одно дело» из-за потолка и «одно
  // дело» из-за экрана — разные вещи, и человеку важно знать, какая из них.
  const ceiling = left < parallel ? `, потолок ${DEEDS_PER_HOUR} дел в час оставляет ${left}` : "";

  return {
    indices,
    reason:
      indices.length > 1
        ? `беру ${indices.length} дела сразу: бюджет машины позволяет${ceiling}, окна и движок они не делят`
        : heldByEngine > 0
          ? // Шаг 137: причина — именно движок, а не «бюджет или экран»: иначе человек
            // не знает, чего ждать.
            `беру одно дело: движок один, второе на нём было бы медленнее, чем по очереди${ceiling}`
          : `беру одно дело: так разрешает бюджет, потолок или экран${ceiling}`,
  };
}

/** Отметить, трогает ли дело экран — по собранному плану, а не по догадке. */
export function markScreen(
  items: readonly QueueItem[],
  id: string,
  touchesScreen: boolean,
): QueueItem[] {
  return items.map((item) => (item.id === id ? { ...item, touchesScreen } : item));
}

/** Отметить, нужен ли делу движок (шаг 137) — по факту плана, а не по словам. */
export function markEngine(items: readonly QueueItem[], id: string, needsEngine: boolean): QueueItem[] {
  return items.map((item) => (item.id === id ? { ...item, needsEngine } : item));
}

/** Остановить всё, что ещё не начато. Начатое не трогаем: его доводят до шага. */
export function stopRemaining(items: readonly QueueItem[]): QueueItem[] {
  return items.map((item) =>
    item.state === "waiting"
      ? { ...item, state: "stopped", note: "остановлено вами: не начиналось" }
      : item,
  );
}

/**
 * Вернуть дело к человеку: «нужно ваше слово» — не тупик.
 *
 * Слово, которого ждёт очередь, звучит на этом же экране. Если его набирать заново,
 * человек повторяет задачу и теряет то, что уже собрано. Поэтому дело становится
 * ждущим, а с него снимается «нужно слово»: очередь снова возьмёт его, когда
 * разрешение уже будет дано. Начатое и законченное не трогаем.
 */
export function revive(items: readonly QueueItem[], id: string): QueueItem[] {
  return items.map((item) =>
    item.id === id && item.state === "held"
      ? { ...item, state: "waiting", note: "" }
      : item,
  );
}

/**
 * Убрать дело из очереди. Сделанное и идущее не убираем: отчёт о нём — не мусор,
 * а идущее всё равно доводится до шага, где его можно бросить.
 */
export function remove(items: readonly QueueItem[], id: string): QueueItem[] {
  return items.filter(
    (item) => item.id !== id || item.state === "running" || item.state === "done",
  );
}

/**
 * Остановить одну цель, не трогая остальные.
 *
 * Зачем отдельно от общего «стоп». Цели — разные работы: «наведи порядок в загрузках» и
 * «проверь обновления» не связаны ничем, кроме того, что человек попросил обе. Бросить
 * всё из-за одной надоевшей цели — то же самое, что выдернуть шнур из-за одной лампы.
 *
 * Начатое не трогаем: его доводят до шага, где можно бросить. Останавливается только то,
 * что ещё не начиналось, — и об этом сказано в самом деле.
 */
export function stopGoal(items: readonly QueueItem[], origin: string): QueueItem[] {
  return items.map((item) =>
    item.origin === origin && item.state === "waiting"
      ? { ...item, state: "stopped", note: "остановлено вами: не начиналось" }
      : item,
  );
}

/** Сколько чего в очереди — одной строкой для экрана. */
export function summary(items: readonly QueueItem[]): {
  waiting: number;
  running: number;
  done: number;
  failed: number;
  held: number;
} {
  const count = (state: QueueState) => items.filter((item) => item.state === state).length;
  return {
    waiting: count("waiting"),
    running: count("running"),
    done: count("done"),
    failed: count("failed"),
    held: count("held"),
  };
}

/**
 * Сколько раз пробуем одно дело, если с первого раза ничего не сделалось.
 *
 * Два, а не десять: повтор — это шанс на случайную помеху (окно не успело открыться,
 * файл был занят), а не способ долбить машину, пока не повезёт. И повторяем мы только
 * пустую неудачу: если хоть один шаг уже сделался, второй прогон сделал бы его дважды.
 */
export const MAX_TRIES = 2;

/** Итог одной попытки: что действительно сделано и чем она кончилась. */
export interface TryOutcome {
  /** Сколько шагов отчиталось «сделано». Ноль — не сделалось ничего. */
  completed: number;
  /** Причина остановки. `null` — план дошёл до конца. */
  stopped: string | null;
}

/**
 * Стоит ли повторить дело.
 *
 * Правила, по которым это решается, важнее самого повтора:
 *
 *  * **сделано — повторять нечего.** Успех не нуждается в второй попытке;
 *  * **хоть что-то сделано — второй раз нельзя.** Повтор целого плана после половины
 *    сделал бы половину дважды: файлы переместились бы ещё раз, письмо ушло бы ещё раз;
 *  * **ничего не сделано — одна повторная попытка.** Тут нет риска двойного действия,
 *    зато есть шанс, что помеха была случайной;
 *  * **две пустые попытки — хватит.** Дальше это уже не усердие, а долбёжка.
 */
export function retry(
  outcome: TryOutcome,
  tries: number,
): { again: boolean; why: string } {
  if (outcome.stopped === null) {
    return { again: false, why: "дело сделано: повторять нечего" };
  }

  if (outcome.completed > 0) {
    const steps = outcome.completed === 1 ? "шаг" : "шага";
    return {
      again: false,
      why: `${outcome.completed} ${steps} уже сделано — второй прогон сделал бы их дважды`,
    };
  }

  if (tries >= MAX_TRIES) {
    return {
      again: false,
      why: `попыток уже ${tries}, и ни одна ничего не сделала — больше не пробую: повторять одно и то же в надежде на другое — не усердие`,
    };
  }

  return {
    again: true,
    why: `ни один шаг не сделался (${outcome.stopped}) — пробую ещё раз, попытка ${tries + 1} из ${MAX_TRIES}`,
  };
}

/**
 * Потолок дел в час.
 *
 * Зачем потолок, если человек сказал «работай без меня». Потому что «пока не скажу стоп» —
 * это не «делай что угодно бесконечно»: очередь, которая сама придумывает себе дела, без
 * счёта превращается в машину без тормозов. Двенадцать дел в час — это дело примерно
 * каждые пять минут: работа идёт, а остановить её всё ещё можно одним словом.
 */
export const DEEDS_PER_HOUR = 12;

/** Окно, в котором считается потолок. */
export const HOUR_MS = 60 * 60 * 1000;

/**
 * Счёт дел за окно. Пара чисел, а не список времён: очередь — не архив.
 *
 * Счёт живёт, пока работает приложение, и это сказано на экране: притворяться, что
 * потолок переживает перезапуск, значило бы обещать больше, чем есть.
 */
export interface HourLog {
  /** Когда началось текущее окно, мс. */
  since: number;
  /** Сколько дел начато в этом окне. */
  deeds: number;
}

export function startHour(now: number): HourLog {
  return { since: now, deeds: 0 };
}

/** Перейти в новое окно, если час прошёл. Раньше срока счёт не сбрасывается. */
export function rollHour(log: HourLog, now: number): HourLog {
  return now - log.since >= HOUR_MS ? { since: now, deeds: 0 } : log;
}

/** Отметить начатое дело. Считаются начатые, а не удачные: потолок — про нагрузку. */
export function takeDeed(log: HourLog, now: number): HourLog {
  const rolled = rollHour(log, now);
  return { since: rolled.since, deeds: rolled.deeds + 1 };
}

/** Сколько ещё можно начать в этом часу. Ноль — «больше не начинаю», а не «помедленнее». */
export function hourLeft(log: HourLog, now: number): number {
  return Math.max(0, DEEDS_PER_HOUR - rollHour(log, now).deeds);
}

/** Что с целью: сколько сделано, сколько впереди и сколько встало. */
export interface GoalProgress {
  /** Слова человека, которые он разложил на дела. */
  goal: string;
  done: number;
  /** Ждут или идут. */
  left: number;
  /** Не вышло или требует его слова — это не «впереди», это «разберитесь». */
  stuck: number;
}

export function progress(items: readonly QueueItem[], origin: string): GoalProgress {
  const ofGoal = items.filter((item) => item.origin === origin);
  const count = (...states: QueueState[]) =>
    ofGoal.filter((item) => states.includes(item.state)).length;

  return {
    goal: origin,
    done: count("done"),
    left: count("waiting", "running"),
    stuck: count("failed", "held"),
  };
}

/** Спрашивать ли модель про следующие дела по цели. */
export interface Replenish {
  ask: boolean;
  /** Почему да или почему нет — словами. Молчаливое «нет» неотличимо от поломки. */
  why: string;
}

/**
 * Пора ли продолжать цель.
 *
 * Продолжение — единственное место, где очередь сама решает спросить модель, поэтому
 * правил здесь больше, чем в остальном модуле:
 *
 *  * **дела ещё есть — не спрашиваем.** Новые дела поверх ждущих — это не продолжение,
 *    а суета;
 *  * **не сделалось или нужно слово — не спрашиваем.** Придумать новое дело поверх
 *    провала значит замести следы; сначала человек разбирается с этим;
 *  * **остановили — не спрашиваем.** «Стоп» относится и к тому, чего ещё нет;
 *  * **потолок выбран — не спрашиваем.** Это тот самый счётчик, который отличает
 *    «работает, пока не скажу» от «работает, пока не сломается».
 */
export function replenish(
  items: readonly QueueItem[],
  origin: string,
  log: HourLog,
  now: number,
): Replenish {
  const ofGoal = items.filter((item) => item.origin === origin);

  if (ofGoal.length === 0) {
    return { ask: false, why: "по этой цели ещё нет ни одного дела" };
  }

  if (ofGoal.some((item) => item.state === "waiting" || item.state === "running")) {
    return { ask: false, why: "по цели ещё есть незаконченное дело: продолжение — после него" };
  }

  if (ofGoal.some((item) => item.state === "stopped")) {
    return { ask: false, why: "вы остановили эту цель — новые дела не придумываю" };
  }

  const stuck = ofGoal.find((item) => item.state === "failed" || item.state === "held");
  if (stuck) {
    return {
      ask: false,
      why: `по цели есть дело, которое не сделалось («${stuck.goal}»): новые дела не придумываю, пока это не разобрано`,
    };
  }

  const left = hourLeft(log, now);
  if (left === 0) {
    return {
      ask: false,
      why: `потолок ${DEEDS_PER_HOUR} дел в час выбран: больше сам не начинаю — иначе это не помощь, а работа без тормозов`,
    };
  }

  return {
    ask: true,
    why: `цель «${origin}» не закрыта, а потолок ещё не выбран (${left} из ${DEEDS_PER_HOUR})`,
  };
}

/**
 * Вопрос модели про продолжение — словами человека, а не JSON.
 *
 * Модель видит цель и что по ней уже было; чего она не видит — так это чужих окон и
 * памяти, и это правильно: продолжение не должно знать больше, чем знает человек.
 */
export function continuationQuery(origin: string, items: readonly QueueItem[]): string {
  const lines = items
    .filter(
      (item) =>
        item.origin === origin &&
        (item.state === "done" || item.state === "failed" || item.state === "held"),
    )
    .map((item) => {
      const verdict =
        item.state === "done"
          ? "сделано"
          : item.state === "failed"
            ? "не вышло"
            : "нужно слово человека";
      return `— ${item.goal}: ${verdict}${item.note ? ` (${item.note})` : ""}`;
    });

  return [
    `Цель: «${origin}».`,
    lines.length > 0 ? "Что по ней уже было:" : "По ней ещё ничего не сделано.",
    ...lines,
    "Цель ещё не достигнута. Что делать дальше по этой же цели? Одно-три следующих дела.",
    "Если цель достигнута — так и скажи, без новых дел.",
  ].join("\n");
}

/** Можно ли выполнить этот план без человека. */
export interface Verdict {
  can: boolean;
  /** Почему нельзя — словами, которые человек прочитает и поймёт. */
  why: string;
}

/**
 * Решает не очередь и не модель, а политика: план без подтверждений, без вопросов и без
 * запретов исполним сам; всё остальное ждёт человека. «Модель сказала, значит можно» —
 * ровно то, чего здесь не бывает.
 */
export function unattended(check: PlanCheck | null): Verdict {
  if (!check || !check.plan) {
    return { can: false, why: "план не собрался: нечего исполнять" };
  }

  const broken = check.problems[0];
  if (broken) {
    return {
      can: false,
      why: broken.position > 0 ? `шаг ${broken.position}: ${broken.problem}` : broken.problem,
    };
  }

  const question = check.questions[0];
  if (question) {
    return { can: false, why: `нужно ваше слово: ${question.label}` };
  }

  const gate = check.gates.find((item) => item.wants_approval || item.decision === "deny");
  if (gate) {
    return {
      can: false,
      why:
        gate.decision === "deny"
          ? `шаг ${gate.position} запрещён политикой: ${gate.risk}`
          : `шаг ${gate.position} требует вашего подтверждения (${gate.risk})`,
    };
  }

  return { can: true, why: "можно без вас: ни подтверждений, ни вопросов" };
}

/**
 * Хватает ли уже сказанной фразы, чтобы начать.
 *
 * Пустые ворота — не разрешение: очередь может так ждать явного режима «без меня»,
 * а экран разговора не должен сам нажимать кнопку, если политика шаг не назвала `allow`.
 */
export function phraseIsEnough(check: PlanCheck | null): boolean {
  if (!unattended(check).can || !check?.plan) return false;
  const steps = check.plan.steps.length;
  return (
    steps > 0 &&
    check.gates.length === steps &&
    check.gates.every((gate) => gate.decision === "allow" && !gate.wants_approval)
  );
}
