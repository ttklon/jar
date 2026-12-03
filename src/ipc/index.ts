/**
 * Единственная точка доступа UI к ядру.
 *
 * В приложении работает адаптер Tauri, в браузере (разработка и предпросмотр) —
 * dev-адаптер, читающий те же данные из репозитория. Компоненты не знают, какой
 * из них подключён, поэтому верстку можно делать без Rust-тулчейна.
 */

export type {
  Action,
  PauseExplains,
  StartupRow,
  StartupStatus,
  PeopleBook,
  PersonRow,
  UnfinishedNeed,
  UnfinishedSaved,
  RollbackFile,
  ScheduleRow,
  WhenThenRow,
  Autostart,
  DataPlace,
  DataTotals,
  ResourceReport,
  SelfCheckVerdict,
  AuditEvent,
  AuditKind,
  ConfirmToken,
  Decision,
  Downloaded,
  EngineStatus,
  CustomHand,
  Episode,
  Evidence,
  Fact,
  FlowInput,
  FlowStepView,
  FlowView,
  HashCheck,
  Learning,
  ModelFile,
  ModelSpec,
  ModelsView,
  ParamSpec,
  Plan,
  PlanAnswer,
  PlanCheck,
  PlanGate,
  PlanQuestion,
  PlanItem,
  PlanProblem,
  PlanReport,
  PlanReviewCandidate,
  PlanReviewPage,
  ProfileOpView,
  ProfileView,
  ReadinessStatus,
  RegistrySnapshot,
  RegistryStats,
  RunRecord,
  RunStep,
  Risk,
  RoleView,
  RuntimeSpec,
  SmokeResult,
  ForegroundWindow,
  HandDraft,
  IsolationStatus,
  Proposal,
  TrialReport,
  UndoEntry,
  UndoKind,
  UndoPreview,
  UndoReport,
  UndoStep,
  VoiceTrayStatus,
  Thought,
  SpeechStatus,
  Sight,
  StepResult,
  Tier,
  ToolView,
  MachineState,
  Presence,
  UiDump,
  UiElement,
  UiPress,
  UiTyped,
} from "./types";
export { RISK_ORDER, STATUS_ORDER, TIER_ORDER } from "./types";

import { completePlanReport, UNCONFIRMED_REPORT } from "../lib/planReport";

import type { Autostart, AuditEvent, DataPlace, DataTotals, ResourceReport, SelfCheckVerdict, ConfirmToken, CustomHand, Downloaded, EngineStatus, Episode, Fact, FlowView, ForegroundWindow, HandDraft, HashCheck, HotkeyView, PauseExplains, PeopleBook, RollbackFile, StartupStatus, UnfinishedNeed, UnfinishedSaved, ScheduleRow, WhenThenRow, IsolationStatus, Learning, MachineState, Presence, UiPress, UiTyped, ModelsView, Plan, PlanAnswer, PlanCheck, PlanItem, PlanReport, PlanReviewCandidate, PlanReviewPage, ProfileView, NetworkAddress, AddressProbe, ReadinessStatus, RemovedAll, RoleView, RunRecord, SmokeResult, WakeReport, SpeechStatus, StepResult, Thought, ToolView, TrialReport, UiDump, UndoPreview, UndoReport, VoiceTrayStatus } from "./types";

/** Ядро Tauri ставит это поле на window до загрузки фронтенда. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function registrySnapshot() {
  if (isTauri()) {
    const { registrySnapshot: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { registrySnapshot: fromData } = await import("./dev");
  return fromData();
}

// ── Инструменты ──────────────────────────────────────────────────────────────

export async function listTools(): Promise<ToolView[]> {
  if (isTauri()) {
    const { listTools: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { listTools: fromData } = await import("./dev");
  return fromData();
}

/** В браузере инструменты не выполняются: это делает только ядро. */
export async function runTool(
  registry: string,
  params: Record<string, string>,
  token?: number,
): Promise<StepResult> {
  if (isTauri()) {
    const { runTool: fromCore } = await import("./tauri");
    return fromCore(registry, params, token);
  }
  const { runTool: fromData } = await import("./dev");
  return fromData(registry, params, token);
}

export async function confirmTool(
  registry: string,
  params: Record<string, string>,
): Promise<ConfirmToken> {
  if (isTauri()) {
    const { confirmTool: fromCore } = await import("./tauri");
    return fromCore(registry, params);
  }
  const { confirmTool: fromData } = await import("./dev");
  return fromData(registry, params);
}

export async function cancelTool(): Promise<void> {
  if (isTauri()) {
    const { cancelTool: fromCore } = await import("./tauri");
    return fromCore();
  }
}

// ── Сценарии ────────────────────────────────────────────────────────────────
//
// Сценарий — это данные, а не отдельная команда ядра: шаги исполняются тем же
// `runTool`, что и одиночный инструмент, со своими подтверждениями и журналом.

export async function listFlows(): Promise<FlowView[]> {
  if (isTauri()) {
    const { listFlows: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { listFlows: fromData } = await import("./dev");
  return fromData();
}

/** Самопроверка обещаний. В браузере — пусто: проверять там нечего. */
export async function selfCheck(): Promise<SelfCheckVerdict[]> {
  if (isTauri()) {
    const { selfCheck: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { selfCheck: fromData } = await import("./dev");
  return fromData();
}

/**
 * Ремонт одной вещи, названной проверкой себя.
 *
 * В браузере чинить нечего: файлов и базы здесь нет. Это не ошибка, а пустой
 * ответ — экран скажет «в браузере чинить нечего», а не покажет успех.
 */
export async function repair(what: string): Promise<string> {
  if (isTauri()) {
    const { repair: fromCore } = await import("./tauri");
    return fromCore(what);
  }
  return "";
}

/** Где приложение держит файлы и сколько они занимают. В браузере — пусто. */
/** Где приложение тратит ресурсы (шаг 400). В браузере — пустая сводка. */
export async function resourceReport(): Promise<ResourceReport> {
  if (!isTauri()) {
    return { metrics: [], over: 0, unknown: 0, summary: "в браузере ядра нет: измерять нечего" };
  }
  const { resourceReport: fromCore } = await import("./tauri");
  return fromCore();
}

export async function dataPlaces(): Promise<DataPlace[]> {
  if (isTauri()) {
    const { dataPlaces: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { dataPlaces: fromData } = await import("./dev");
  return fromData();
}

/**
 * Сколько занимает установка целиком.
 *
 * `null` — не «ноль байт», а «посчитать нечего»: в браузере установки нет. Экран
 * обязан различать эти два ответа, иначе он соврёт про размер.
 */
export async function dataTotals(): Promise<DataTotals | null> {
  if (isTauri()) {
    const { dataTotals: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { dataTotals: fromData } = await import("./dev");
  return fromData();
}

// ── Откат за сессию ─────────────────────────────────────────────────────────

/** Что можно вернуть из сделанного в этом запуске. Ничего не меняет. */
export async function undoReport(): Promise<UndoPreview> {
  if (isTauri()) {
    const { undoReport: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { undoReport: fromData } = await import("./dev");
  return fromData();
}

/** Вернуть сделанное в этом запуске: в обратном порядке, с проверкой до и после шага. */
export async function undoApply(): Promise<UndoReport> {
  if (isTauri()) {
    const { undoApply: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { undoApply: fromData } = await import("./dev");
  return fromData();
}

// ── Автозапуск ──────────────────────────────────────────────────────────────
//
// Три команды, а не одна «переключи»: посмотреть, включить, выключить. Так
// «показать состояние» нельзя перепутать с «поменять», и каждая кнопка делает
// ровно то, что написано.

/** Включён ли автозапуск и что именно запустится. Ничего не меняет. */
/**
 * Расписания: список, добавление, пауза, отмена.
 *
 * В браузере расписаний нет — и это говорится словами, а не пустым списком,
 * который выглядит как «ничего не настроено».
 */
export async function schedules(): Promise<ScheduleRow[]> {
  if (isTauri()) {
    const { schedules: fromCore } = await import("./tauri");
    return fromCore();
  }
  return [];
}

export async function scheduleAdd(what: string, cadence: string, minute: number): Promise<ScheduleRow[]> {
  if (isTauri()) {
    const { scheduleAdd: fromCore } = await import("./tauri");
    return fromCore(what, cadence, minute);
  }
  throw new Error("в браузере расписание не сохраняется: список ведёт приложение");
}

/**
 * Тихий старт (шаг 453). В браузере запуска нет вовсе — поэтому не «выключено»,
 * а честное «здесь не проверить»: пустой список строк и `quiet: false`.
 */
export async function startupStatus(): Promise<StartupStatus> {
  if (isTauri()) {
    const { startupStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  return { quiet: false, rows: [] };
}

export async function startupSetQuiet(quiet: boolean): Promise<boolean> {
  if (isTauri()) {
    const { startupSetQuiet: fromCore } = await import("./tauri");
    return fromCore(quiet);
  }
  throw new Error("в браузере тихий старт не настраивается: запуска здесь нет");
}

/**
 * Пауза (шаг 441): в браузере её нет — пауза это состояние ядра, и вкладка
 * не может «поставить на паузу» приложение, которого рядом нет.
 */
export async function paused(): Promise<boolean> {
  if (isTauri()) {
    const { paused: fromCore } = await import("./tauri");
    return fromCore();
  }
  return false;
}

export async function setPaused(on: boolean): Promise<boolean> {
  if (isTauri()) {
    const { setPaused: fromCore } = await import("./tauri");
    return fromCore(on);
  }
  throw new Error("в браузере пауза не ставится: она живёт в приложении");
}

export async function pauseExplains(): Promise<PauseExplains> {
  if (isTauri()) {
    const { pauseExplains: fromCore } = await import("./tauri");
    const [stops, keeps] = await fromCore();
    return { stops, keeps };
  }
  return { stops: [], keeps: [] };
}

/**
 * Незавершённое дело (шаг 458).
 *
 * В браузере сохранять некуда и нечего: приложение живёт в файле, а браузерная
 * вкладка закрывается без нашего участия. Отвечаем честно, а не «сохранено».
 */
export async function unfinishedSet(need: UnfinishedNeed): Promise<void> {
  if (isTauri()) {
    const { unfinishedSet: fromCore } = await import("./tauri");
    return fromCore(need);
  }
  return;
}

export async function unfinished(): Promise<UnfinishedNeed | null> {
  if (isTauri()) {
    const { unfinished: fromCore } = await import("./tauri");
    return fromCore();
  }
  return null;
}

export async function unfinishedForget(): Promise<void> {
  if (isTauri()) {
    const { unfinishedForget: fromCore } = await import("./tauri");
    return fromCore();
  }
  return;
}

export async function unfinishedSave(): Promise<UnfinishedSaved> {
  if (isTauri()) {
    const { unfinishedSave: fromCore } = await import("./tauri");
    return fromCore();
  }
  return {
    allow: true,
    items: [],
    said: "в браузере сохранять нечего: вкладка закрывается без нашего участия",
  };
}

/**
 * Люди за компьютером: список и кто действует сейчас.
 *
 * В браузере профилей нет — пустой список с честной причиной, а не «профиль
 * один»: врать про людей хуже, чем не показывать.
 */
export async function people(): Promise<PeopleBook> {
  if (isTauri()) {
    const { people: fromCore } = await import("./tauri");
    return fromCore();
  }
  return { current: "", people: [] };
}

export async function personAdd(name: string, guest: boolean): Promise<PeopleBook> {
  if (isTauri()) {
    const { personAdd: fromCore } = await import("./tauri");
    return fromCore(name, guest);
  }
  throw new Error("в браузере профиль не заводится: список людей ведёт приложение");
}

/** Переключить «это я». Дело не начинается заново — переключение встраивается. */
export async function personSwitch(id: string): Promise<PeopleBook> {
  if (isTauri()) {
    const { personSwitch: fromCore } = await import("./tauri");
    return fromCore(id);
  }
  throw new Error("в браузере переключать нечего: список людей ведёт приложение");
}

export async function personRemove(id: string): Promise<PeopleBook> {
  if (isTauri()) {
    const { personRemove: fromCore } = await import("./tauri");
    return fromCore(id);
  }
  throw new Error("в браузере удалять нечего: список людей ведёт приложение");
}

/**
 * Файл предыдущей версии рядом с программой.
 *
 * В браузере папки программы нет — отвечаем «файла нет» с причиной, а не
 * выдуманным откатом.
 */
export async function rollbackFile(): Promise<RollbackFile> {
  if (isTauri()) {
    const { rollbackFile: fromCore } = await import("./tauri");
    return fromCore();
  }
  return {
    file: "",
    bytes: 0,
    looked_in: "в браузере папки программы нет: откат проверяется только в приложении",
  };
}

/**
 * Правила «когда …, тогда …»: список, добавление, выключение без удаления.
 *
 * В браузере правил нет — сказано словами, а не пустым списком.
 */
export async function whenThenRules(): Promise<WhenThenRow[]> {
  if (isTauri()) {
    const { whenThenRules: fromCore } = await import("./tauri");
    return fromCore();
  }
  return [];
}

export async function whenThenAdd(kind: string, when: string, then: string, risky: boolean): Promise<WhenThenRow[]> {
  if (isTauri()) {
    const { whenThenAdd: fromCore } = await import("./tauri");
    return fromCore(kind, when, then, risky);
  }
  throw new Error("в браузере правило не сохраняется: список ведёт приложение");
}

export async function whenThenSetOn(id: string, on: boolean): Promise<WhenThenRow[]> {
  if (isTauri()) {
    const { whenThenSetOn: fromCore } = await import("./tauri");
    return fromCore(id, on);
  }
  throw new Error("в браузере нечего выключать: список ведёт приложение");
}

export async function whenThenRemove(id: string): Promise<WhenThenRow[]> {
  if (isTauri()) {
    const { whenThenRemove: fromCore } = await import("./tauri");
    return fromCore(id);
  }
  throw new Error("в браузере нечего удалять: список ведёт приложение");
}

/**
 * Что делать с пропущенным запуском — выбор у конкретного правила.
 *
 * Не общая настройка: человек не должен искать, почему одно правило догоняет,
 * а другое нет.
 */
export async function schedulePolicy(id: string, policy: string): Promise<ScheduleRow[]> {
  if (isTauri()) {
    const { schedulePolicy: fromCore } = await import("./tauri");
    return fromCore(id, policy);
  }
  throw new Error("в браузере нечего настраивать: список ведёт приложение");
}

export async function schedulePause(id: string, paused: boolean): Promise<ScheduleRow[]> {
  if (isTauri()) {
    const { schedulePause: fromCore } = await import("./tauri");
    return fromCore(id, paused);
  }
  throw new Error("в браузере нечего ставить на паузу: список ведёт приложение");
}

export async function scheduleRemove(id: string): Promise<ScheduleRow[]> {
  if (isTauri()) {
    const { scheduleRemove: fromCore } = await import("./tauri");
    return fromCore(id);
  }
  throw new Error("в браузере нечего отменять: список ведёт приложение");
}

/**
 * Какая горячая клавиша действует.
 *
 * В браузере ядра нет, поэтому занятость проверить нечем — и это говорится
 * прямо (`known: false`), а не выдаётся за «свободна».
 */
export async function hotkeyCurrent(): Promise<HotkeyView> {
  if (isTauri()) {
    const { hotkeyCurrent: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { hotkeyCurrent: fromData } = await import("./dev");
  return fromData();
}

/**
 * Назначить горячую клавишу.
 *
 * Проверка занятости идёт в ядре **до** сохранения: при отказе прежняя клавиша
 * остаётся действующей, а причина приходит словами. В браузере сообщается, что
 * назначить некуда.
 */
export async function hotkeyAssign(spec: string): Promise<HotkeyView> {
  if (isTauri()) {
    const { hotkeyAssign: fromCore } = await import("./tauri");
    return fromCore(spec);
  }
  const { hotkeyAssign: fromData } = await import("./dev");
  return fromData(spec);
}

export async function autostartStatus(): Promise<Autostart> {
  if (isTauri()) {
    const { autostartStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { autostartStatus: fromData } = await import("./dev");
  return fromData();
}

/** Включить. В браузере — честный отказ, а не «сделано». */
export async function autostartEnable(): Promise<Autostart> {
  if (isTauri()) {
    const { autostartEnable: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { autostartEnable: fromData } = await import("./dev");
  return fromData();
}

/** Выключить. Отсутствие записи — не ошибка: цель уже достигнута. */
export async function autostartDisable(): Promise<Autostart> {
  if (isTauri()) {
    const { autostartDisable: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { autostartDisable: fromData } = await import("./dev");
  return fromData();
}

// ── Журнал ──────────────────────────────────────────────────────────────────

/** Последние события журнала, новые сверху. В браузере журнала нет. */
export async function auditTail(limit = 100): Promise<AuditEvent[]> {
  if (isTauri()) {
    const { auditTail: fromCore } = await import("./tauri");
    return fromCore(limit);
  }
  const { auditTail: fromData } = await import("./dev");
  return fromData(limit);
}

// ── Профили приложений ──────────────────────────────────────────────────────

/** Каталог приложений: описание операций и что из них уже исполняется. */
export async function listProfiles(): Promise<ProfileView[]> {
  if (isTauri()) {
    const { listProfiles: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { listProfiles: fromData } = await import("./dev");
  return fromData();
}

// ── Память ──────────────────────────────────────────────────────────────────

/**
 * Последние запуски из памяти приложения. В отличие от журнала это структура:
 * запуск, шаг, итог. В браузере памяти нет — там пусто.
 */
export async function memoryRuns(limit = 20): Promise<RunRecord[]> {
  if (isTauri()) {
    const { memoryRuns: fromCore } = await import("./tauri");
    return fromCore(limit);
  }
  const { memoryRuns: fromData } = await import("./dev");
  return fromData(limit);
}

/** Список записей, блокирующих цель. В браузере памяти нет — это ошибка, не пустота. */
export async function plansNeedingReview(goal: string): Promise<PlanReviewCandidate[]> {
  if (!isTauri()) throw new Error("память приложения в браузере недоступна");
  const { plansNeedingReview: fromCore } = await import("./tauri");
  return fromCore(goal);
}

/** Страница блокирующих записей по всем целям; ошибки чтения не превращаются в пустоту. */
export async function allPlansNeedingReview(before: number | null = null): Promise<PlanReviewPage> {
  if (!isTauri()) throw new Error("память приложения в браузере недоступна");
  const { allPlansNeedingReview: fromCore } = await import("./tauri");
  return fromCore(before);
}

/** Отметка решения не запускает действие и не проверяет его результат. */
export async function acknowledgeStoppedPlan(id: number, snapshot: string): Promise<void> {
  if (!isTauri()) throw new Error("память приложения в браузере недоступна");
  const { acknowledgeStoppedPlan: fromCore } = await import("./tauri");
  return fromCore(id, snapshot);
}

/**
 * Поиск по прошлым запускам: «что я делал с этой папкой?». Каждое слово запроса
 * обязано найтись; ответ называет совпавшие слова.
 */
export async function searchEpisodes(query: string, limit = 20): Promise<Episode[]> {
  if (isTauri()) {
    const { searchEpisodes: fromCore } = await import("./tauri");
    return fromCore(query, limit);
  }
  const { searchEpisodes: fromData } = await import("./dev");
  return fromData(query, limit);
}

// ── Поиск по реестру ────────────────────────────────────────────────────────

/**
 * «Что нужно сделать?» — поиск действий по фразе. В приложении считает Rust
 * (`planner.rs`), в браузере — его зеркало (`src/lib/planner.ts`). Возвращается не
 * план, а кандидаты: у каждого видно решение политики и есть ли уже инструмент.
 */
export async function planFor(query: string, limit = 8): Promise<PlanItem[]> {
  if (isTauri()) {
    const { planFor: fromCore } = await import("./tauri");
    return fromCore(query, limit);
  }
  const { planFor: fromData } = await import("./dev");
  return fromData(query, limit);
}

// ── Модели ──────────────────────────────────────────────────────────────────

/**
 * Что лежит в папке моделей. Ядро читает заголовки `.gguf`; в браузере папки нет,
 * поэтому список пуст, а путь пустой — экран честно об этом говорит.
 */
export async function listModels(): Promise<ModelsView> {
  if (isTauri()) {
    const { listModels: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { listModels: fromData } = await import("./dev");
  return fromData();
}

/** Сверка хеша файла модели: та же папка, тот же вопрос, ответ из памяти. */
export async function verifyModel(name: string): Promise<HashCheck> {
  if (isTauri()) {
    const { verifyModel: fromCore } = await import("./tauri");
    return fromCore(name);
  }
  const { verifyModel: fromData } = await import("./dev");
  return fromData(name);
}

/**
 * Скачать файл модели по ссылке. Ссылку даёт человек: приложение не знает адресов,
 * которые не проверило. В браузере скачивания нет — файлов на диске тоже нет.
 */
export async function downloadModel(
  url: string,
  name: string,
  sha256?: string,
): Promise<Downloaded> {
  if (isTauri()) {
    const { downloadModel: fromCore } = await import("./tauri");
    return fromCore(url, name, sha256);
  }
  const { downloadModel: fromData } = await import("./dev");
  return fromData(url, name, sha256);
}

/**
 * Удалить файл модели. Необратимо, поэтому вызывается только после подтверждения
 * в интерфейсе; в браузере файлов нет — там отказ, а не тихий успех.
 */
export async function removeModel(name: string): Promise<void> {
  if (isTauri()) {
    const { removeModel: fromCore } = await import("./tauri");
    return fromCore(name);
  }
  const { removeModel: fromData } = await import("./dev");
  return fromData(name);
}

/** Отменить текущее скачивание. Скачивания нет — не ошибка. */
export async function cancelDownload(): Promise<void> {
  if (isTauri()) {
    const { cancelDownload: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { cancelDownload: fromData } = await import("./dev");
  return fromData();
}

/** Сколько байт уже скачано в `<имя>.part`. `null` — скачивания нет. */
export async function downloadProgress(name: string): Promise<number | null> {
  if (isTauri()) {
    const { downloadProgress: fromCore } = await import("./tauri");
    return fromCore(name);
  }
  const { downloadProgress: fromData } = await import("./dev");
  return fromData(name);
}

// ── Готовность к первому разговору ──────────────────────────────────────────

/**
 * Готовность к первому разговору: движок, модель, локальное распознавание, место.
 * Только чтение — ничего не скачивает и не запускает. В браузере машины нет,
 * поэтому состояния честные («не найден»), а каталог — те же данные.
 */
/**
 * Все сетевые адреса приложения. В браузере ядра нет, но адреса те же: они
 * лежат в `data/readiness.json`, а не в бинарнике.
 */
export async function networkAddresses(): Promise<NetworkAddress[]> {
  if (isTauri()) {
    const { networkAddresses: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { networkAddresses: fromData } = await import("./dev");
  return fromData();
}

/**
 * Проверить адреса живьём: что серверы отвечают на самом деле.
 *
 * В браузере нечего проверять: `probe_network` — команда ядра, а браузерная
 * сборка ядра не имеет. Пустой список читается как «проверка не делалась», и
 * карточка говорит это словами, а не показывает пустоту как успех.
 */
export async function probeNetwork(): Promise<AddressProbe[]> {
  if (isTauri()) {
    const { probeNetwork: fromCore } = await import("./tauri");
    return fromCore();
  }
  return [];
}

/**
 * Удалить всё скачанное: модели и движки — одной командой.
 *
 * В браузере удалять нечего (файлов нет), и это не ошибка: возвращается пустой
 * итог. Врать «удалено» там было бы хуже, чем не удалить.
 */
export async function removeEverything(): Promise<RemovedAll> {
  if (isTauri()) {
    const { removeEverything: fromCore } = await import("./tauri");
    return fromCore();
  }
  return { freed_bytes: 0, removed: [], kept: [] };
}

export async function readinessStatus(): Promise<ReadinessStatus> {
  if (isTauri()) {
    const { readinessStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { readinessStatus: fromData } = await import("./dev");
  return fromData();
}





/**
 * Запустить движок (если ещё не запущен) и проверить разговор одним безопасным вопросом.
 * Ничего не скачивает. Вызов — явная кнопка или фраза, которой нужна уже установленная модель.
 */
export async function smokeCheck(): Promise<SmokeResult> {
  if (isTauri()) {
    const { smokeCheck: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { smokeCheck: fromData } = await import("./dev");
  return fromData();
}

/**
 * Машина проснулась: проверить движок и, если он умер, поднять.
 *
 * В браузере (без Tauri) спящей машины нет — отвечаем «нечего делать», честно
 * назвав причину, вместо выдуманного перезапуска.
 */
export async function afterWake(): Promise<WakeReport> {
  if (isTauri()) {
    const { afterWake: fromCore } = await import("./tauri");
    return fromCore();
  }
  return {
    action: "nothing",
    note: "в браузере нет движка, который мог бы не пережить сон",
    running: false,
  };
}

// ── Движок моделей ──────────────────────────────────────────────────────────

/** Состояние `llama-server`: найден ли бинарник и запущен ли он. */
export async function engineStatus(): Promise<EngineStatus> {
  if (isTauri()) {
    const { engineStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { engineStatus: fromData } = await import("./dev");
  return fromData();
}

/**
 * Запустить движок с файлом модели. В браузере процессов нет — там отказ,
 * и он честно объясняет, почему.
 */
export async function startEngine(name: string): Promise<EngineStatus> {
  if (isTauri()) {
    const { startEngine: fromCore } = await import("./tauri");
    return fromCore(name);
  }
  const { startEngine: fromData } = await import("./dev");
  return fromData(name);
}

/** Остановить движок. В приложении это делает ядро по PID. */
export async function stopEngine(): Promise<EngineStatus> {
  if (isTauri()) {
    const { stopEngine: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { stopEngine: fromData } = await import("./dev");
  return fromData();
}

// ── Роли моделей ────────────────────────────────────────────────────────────

/** Роли и то, что на них назначено. В браузере назначений нет — память живёт в ядре. */
export async function listRoles(): Promise<RoleView[]> {
  if (isTauri()) {
    const { listRoles: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { listRoles: fromData } = await import("./dev");
  return fromData();
}

/** Назначить файл на роль. Ядро проверит, что файл существует. */
export async function assignRole(role: string, name: string): Promise<RoleView[]> {
  if (isTauri()) {
    const { assignRole: fromCore } = await import("./tauri");
    return fromCore(role, name);
  }
  const { assignRole: fromData } = await import("./dev");
  return fromData(role, name);
}

/** Снять назначение с роли. */
export async function clearRole(role: string): Promise<RoleView[]> {
  if (isTauri()) {
    const { clearRole: fromCore } = await import("./tauri");
    return fromCore(role);
  }
  const { clearRole: fromData } = await import("./dev");
  return fromData(role);
}

// ── Планы ───────────────────────────────────────────────────────────────────

/**
 * Проверить план из JSON: каждая строка — реестр, у каждой есть «рука», политика не
 * против, у шага есть «зачем». Ничего не исполняет.
 */
export async function checkPlan(json: string): Promise<PlanCheck> {
  if (isTauri()) {
    const { checkPlan: fromCore } = await import("./tauri");
    return fromCore(json);
  }
  const { checkPlan: fromData } = await import("./dev");
  return fromData(json);
}

/** Запустить проверенный план. `approved` — номера шагов, которые человек разрешил. */
/**
 * Запустить план. `fromStep` — с какого шага продолжать (с единицы).
 *
 * Зачем параметр, а не «всегда с первого». Дело, прерванное на третьем шаге,
 * при возврате к нему не должно начинаться заново: первые два шага уже сделаны,
 * и повторить их — значит второй раз создать папку или второй раз удалить файл.
 * По умолчанию поведение прежнее: с первого шага.
 */
/**
 * Где остановился прерванный запуск этой цели (шаг 141).
 *
 * `null` — незавершённый запуск с этой целью не найден. Ошибки чтения,
 * незавершённый запуск и отсутствие ядра требуют проверки, не автоповтора.
 */
export async function planCheckpoint(goal: string, total: number): Promise<number | null> {
  if (isTauri()) {
    const { planCheckpoint: fromCore } = await import("./tauri");
    return fromCore(goal, total);
  }
  throw new Error("память запусков недоступна в браузере");
}

export async function runPlan(
  json: string,
  approved: number[],
  fromStep?: number,
): Promise<PlanReport> {
  if (isTauri()) {
    const { runPlan: fromCore } = await import("./tauri");
    const report = await fromCore(json, approved, fromStep ?? null);
    if (!report || !Array.isArray(report.steps)) throw new Error(UNCONFIRMED_REPORT);
    if (report.stopped === null) {
      let plan: Plan;
      try { plan = JSON.parse(json) as Plan; } catch { throw new Error(UNCONFIRMED_REPORT); }
      if (!plan || !completePlanReport(plan, report)) throw new Error(UNCONFIRMED_REPORT);
    } else if (typeof report.stopped !== "string" || !report.stopped.trim()) {
      throw new Error(UNCONFIRMED_REPORT);
    }
    return report;
  }
  const { runPlan: fromData } = await import("./dev");
  return fromData(json, approved);
}

/**
 * Черновик плана по сказанному: один шаг из реестра, который приложение правда умеет,
 * с данными из памяти прошлого запуска. `null` — предложить нечего.
 */
export async function draftPlan(query: string): Promise<PlanCheck | null> {
  if (isTauri()) {
    const { draftPlan: fromCore } = await import("./tauri");
    return fromCore(query);
  }
  const { draftPlan: fromData } = await import("./dev");
  return fromData(query);
}

/**
 * Ответить на вопросы плана: вписать недостающие данные и перепроверить.
 * Это уточнение, а не запуск — запуск остаётся отдельным решением.
 */
export async function fillPlan(json: string, answers: PlanAnswer[]): Promise<PlanCheck> {
  if (isTauri()) {
    const { fillPlan: fromCore } = await import("./tauri");
    return fromCore(json, answers);
  }
  const { fillPlan: fromData } = await import("./dev");
  return fromData(json, answers);
}

/** Сохранить проверенный план в памяти. Невалидный не сохраняется. */
export async function savePlan(json: string): Promise<PlanCheck> {
  if (isTauri()) {
    const { savePlan: fromCore } = await import("./tauri");
    return fromCore(json);
  }
  const { savePlan: fromData } = await import("./dev");
  return fromData(json);
}

export async function lastPlan(): Promise<Plan | null> {
  if (isTauri()) {
    const { lastPlan: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { lastPlan: fromData } = await import("./dev");
  return fromData();
}

// ── Чему учиться ────────────────────────────────────────────────────────────

/**
 * Записать сказанное как задачу на обучение. Вызывается, когда приложение не нашло,
 * чем это выполнить: «не умею» превращается в задачу, а не в тупик.
 */
export async function requestLearning(query: string): Promise<Learning | null> {
  if (isTauri()) {
    const { requestLearning: fromCore } = await import("./tauri");
    return fromCore(query);
  }
  const { requestLearning: fromData } = await import("./dev");
  return fromData(query);
}

/** Всё, чему приложение ещё не научилось, — самое просимое сверху. */
export async function learningRequests(): Promise<Learning[]> {
  if (isTauri()) {
    const { learningRequests: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { learningRequests: fromData } = await import("./dev");
  return fromData();
}

// ── Локальное распознавание ─────────────────────────────────────────────────

/** Попросить модель написать черновик руки. Черновик не исполняется никогда. */
export async function draftHand(key: string): Promise<HandDraft> {
  if (isTauri()) {
    const { draftHand: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { draftHand: fromData } = await import("./dev");
  return fromData();
}

/** Принять проверенный черновик в привнесённые руки. Явное действие человека. */
export async function adoptHand(key: string, title = ""): Promise<CustomHand> {
  if (isTauri()) {
    const { adoptHand: fromCore } = await import("./tauri");
    return fromCore(key, title);
  }
  const { adoptHand: fromData } = await import("./dev");
  return fromData();
}

/** Привнесённые руки: то, что человек добавил сам. */
export async function customHands(): Promise<CustomHand[]> {
  if (isTauri()) {
    const { customHands: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { customHands: fromData } = await import("./dev");
  return fromData();
}

/** Убрать привнесённую руку. */
export async function removeCustomHand(key: string): Promise<void> {
  if (isTauri()) {
    const { removeCustomHand: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { removeCustomHand: fromData } = await import("./dev");
  return fromData();
}

/** Ручной запуск своей руки: только в клетке, только с отчётом. */
export async function runCustomHand(key: string): Promise<TrialReport> {
  if (isTauri()) {
    const { runCustomHand: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { runCustomHand: fromData } = await import("./dev");
  return fromData();
}

/** Последний запуск своей руки. `null` — не запускали. */
export async function customRunReport(key: string): Promise<TrialReport | null> {
  if (isTauri()) {
    const { customRunReport: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { customRunReport: fromData } = await import("./dev");
  return fromData();
}

/** Проба черновика в клетке. Отчёт, а не умение. */
export async function trialHand(key: string): Promise<TrialReport> {
  if (isTauri()) {
    const { trialHand: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { trialHand: fromData } = await import("./dev");
  return fromData();
}

/** Последний отчёт о пробе. `null` — не пробовали. */
export async function trialReport(key: string): Promise<TrialReport | null> {
  if (isTauri()) {
    const { trialReport: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { trialReport: fromData } = await import("./dev");
  return fromData();
}

/** Черновики рук, свежие сверху. */
export async function handDrafts(): Promise<HandDraft[]> {
  if (isTauri()) {
    const { handDrafts: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { handDrafts: fromData } = await import("./dev");
  return fromData();
}

/** Забыть черновик. */
export async function forgetHand(key: string): Promise<void> {
  if (isTauri()) {
    const { forgetHand: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { forgetHand: fromData } = await import("./dev");
  return fromData();
}

/** Спросить модель, что делать. Ничего не выполняет: предложение — не действие. */
export async function think(
  query: string,
  around: { title: string; process: string; screen?: string | null } | null = null,
): Promise<Thought> {
  if (isTauri()) {
    const { think: fromCore } = await import("./tauri");
    return fromCore(query, around);
  }
  const { think: fromData } = await import("./dev");
  return fromData();
}

/**
 * Подписка на куски ответа, пока он ещё пишется.
 *
 * В браузере ядра нет и потока нет: возвращается функция, которая ничего не
 * делает. Это честнее, чем притворяться, что подписка есть, и тише, чем падать.
 */
export async function onThinkPiece(
  handler: (piece: string) => void,
): Promise<() => void> {
  if (isTauri()) {
    const { onThinkPiece: fromCore } = await import("./tauri");
    return fromCore(handler);
  }
  return () => undefined;
}

/**
 * Сказать человеку словами.
 *
 * В браузере модели нет — и это называется, а не изображается: подставить сюда
 * заранее написанную фразу значило бы выдать шаблон за ответ.
 */
export async function say(question: string): Promise<string> {
  if (isTauri()) {
    const { say: fromCore } = await import("./tauri");
    return fromCore(question);
  }
  throw new Error("сказать словами можно только в приложении: в браузере модели нет");
}

/** Что мы спросим у модели по этой фразе: задача, окно, память и найденные руки. */
export async function modelPrompt(
  query: string,
  around: { title: string; process: string; screen?: string | null } | null = null,
): Promise<string> {
  if (isTauri()) {
    const { modelPrompt: fromCore } = await import("./tauri");
    return fromCore(query, around);
  }
  const { modelPrompt: fromData } = await import("./dev");
  return fromData();
}

/** Что приложение уже знает. Пустая память — пустой список, а не ошибка. */
export async function facts(): Promise<Fact[]> {
  if (isTauri()) {
    const { facts: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { facts: fromData } = await import("./dev");
  return fromData();
}

/** Запомнить сказанное, чтобы не спрашивать второй раз. */
export async function rememberFact(key: string, value: string): Promise<void> {
  if (isTauri()) {
    const { rememberFact: fromCore } = await import("./tauri");
    return fromCore(key, value);
  }
  const { rememberFact: fromData } = await import("./dev");
  return fromData(key, value);
}

/** Забыть факт: человек имеет право на «я этого больше не говорил». */
export async function forgetFact(key: string): Promise<void> {
  if (isTauri()) {
    const { forgetFact: fromCore } = await import("./tauri");
    return fromCore(key);
  }
  const { forgetFact: fromData } = await import("./dev");
  return fromData(key);
}

/** Что сейчас перед человеком. В браузере этого нет и быть не может. */
export async function foregroundWindow(): Promise<ForegroundWindow> {
  if (isTauri()) {
    const { foregroundWindow: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { foregroundWindow: fromData } = await import("./dev");
  return fromData();
}

/** Нажать элемент активного окна по имени — только после подтверждения человека. */
export async function uiPress(name: string, confirmed: boolean): Promise<UiPress> {
  if (isTauri()) {
    const { uiPress: fromCore } = await import("./tauri");
    return fromCore(name, confirmed);
  }
  const { uiPress: fromData } = await import("./dev");
  return fromData();
}

/** Ввести текст в поле активного окна — только после подтверждения человека. */
export async function uiType(
  name: string,
  text: string,
  confirmed: boolean,
): Promise<UiTyped> {
  if (isTauri()) {
    const { uiType: fromCore } = await import("./tauri");
    return fromCore(name, text, confirmed);
  }
  const { uiType: fromData } = await import("./dev");
  return fromData();
}

/** Сколько сейчас можно: загрузка, память и присутствие человека. Ничего не запускает. */
export async function machineState(): Promise<MachineState> {
  if (isTauri()) {
    const { machineState: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { machineState: fromData } = await import("./dev");
  return fromData();
}

/**
 * Сказать машине, уходит человек или работает.
 *
 * Это слово, а не запуск: оно меняет только ответ «сколько сейчас можно». Очередь всё
 * равно начинается отдельной кнопкой — молча она не идёт.
 */
export async function declarePresence(said: Presence | null): Promise<MachineState> {
  if (isTauri()) {
    const { declarePresence: fromCore } = await import("./tauri");
    return fromCore(said);
  }
  const { declarePresence: fromData } = await import("./dev");
  return fromData(said);
}

/** Что видно в активном окне — по элементам. В браузере этого нет и быть не может. */
export async function uiDump(max?: number): Promise<UiDump> {
  if (isTauri()) {
    const { uiDump: fromCore } = await import("./tauri");
    return fromCore(max);
  }
  const { uiDump: fromData } = await import("./dev");
  return fromData();
}

/** Потолки запуска на этой машине: что есть и чего нет. */
export async function isolationStatus(): Promise<IsolationStatus> {
  if (isTauri()) {
    const { isolationStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { isolationStatus: fromData } = await import("./dev");
  return fromData();
}

/** Есть ли чем распознавать локально: движок и модель. Ничего не запускает. */
export async function setVoiceTrayStatus(status: VoiceTrayStatus): Promise<void> {
  if (isTauri()) {
    const { setVoiceTrayStatus: fromCore } = await import("./tauri");
    return fromCore(status);
  }
  const { setVoiceTrayStatus: fromData } = await import("./dev");
  return fromData(status);
}

export async function speechStatus(): Promise<SpeechStatus> {
  if (isTauri()) {
    const { speechStatus: fromCore } = await import("./tauri");
    return fromCore();
  }
  const { speechStatus: fromData } = await import("./dev");
  return fromData();
}

/**
 * Распознать запись своим движком. В браузере этого нет и быть не может: движок —
 * это файл рядом с приложением, а не то, что умеет вкладка.
 */
export async function transcribeLocal(audio: number[], signal?: AbortSignal): Promise<string> {
  if (isTauri()) {
    const { transcribeLocal: fromCore } = await import("./tauri");
    return fromCore(audio, signal);
  }
  const { transcribeLocal: fromData } = await import("./dev");
  return fromData(audio);
}

/** Explicit consent: install only pinned Windows x64 runtime; never auto-start. */
export async function downloadRuntime(
  kind: import("./types").RuntimeKind,
): Promise<import("./types").Installed> {
  const adapter = isTauri() ? await import("./tauri") : await import("./dev");
  return adapter.downloadRuntime(kind);
}
/** Only app-managed runtime, with UI confirmation and stopped process. */
export async function removeRuntime(kind: import("./types").RuntimeKind): Promise<void> {
  const adapter = isTauri() ? await import("./tauri") : await import("./dev");
  return adapter.removeRuntime(kind);
}
