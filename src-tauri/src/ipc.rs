//! Команды, которые фронтенд вызывает через `invoke`.
//!
//! Тонкий слой: выдать данные, проверить политику, запустить инструмент, записать
//! журнал. Логика риска — в `policy`, исполнение — в `tools`, проверка — в
//! `verifier`. Формат ответов совпадает с `src/ipc/types.ts`.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::audit::{now_ms, Audit, AuditEvent, AuditKind};
use crate::autostart;
use crate::backup;
use crate::budget;
use crate::container;
use crate::custom;
use crate::diagnostics;
use crate::download::{self, Downloaded};
use crate::evals;
use crate::flows::{self, FlowInput, FlowSpec, FlowStep};
use crate::hand;
use crate::hotkey;
use crate::intent;
use crate::isolation;
use crate::learn::{self, Learning};
use crate::llama;
use crate::llm;
use crate::machine;
use crate::memory::{Episode, Memory, MemoryError, PlanReviewCandidate, PlanReviewPage, RunRecord};
use crate::models::{self, ModelFile};
use crate::people;
use crate::places;
use crate::plan::{self, Answer, Plan, Problem, Question, StepGate};
use crate::planner::{self, PlanItem};
use crate::policy::{self, Decision, PolicyState, TOKEN_TTL};
use crate::profiles::{self, ProfileOperation, ProfileSpec};
use crate::readiness;
use crate::registry::{Action, Registry, RegistrySnapshot};
use crate::restricted;
use crate::roles;
use crate::sandbox::{self, Verdict};
use crate::schedule;
use crate::server::{self, Server};
use crate::step::StepResult;
use crate::stt;
use crate::tools::{self, ParamSpec, ToolSpec};
use crate::trial;
use crate::uia;
use crate::undo;
use crate::window;

/// Всё, что нужно командам. Один `Arc`, чтобы клонировать в фоновый поток.
pub struct Inner {
    pub registry: Registry,
    pub audit: Audit,
    pub memory: Memory,
    /// Папка моделей: модели весят гигабайты, поэтому путь явный, а не «где-то рядом».
    pub models_dir: std::path::PathBuf,
    /// Рядом с этим каталогом лежат данные приложения, логи и `sidecars/`.
    pub base_dir: std::path::PathBuf,
    /// Запущенный движок. Один: две модели на одной видеокарте — это не «параллельно»,
    /// это «обе тормозят».
    pub engine: std::sync::Mutex<Option<Server>>,
    pub asr: Arc<crate::stt_session::Requests>,
    pub policy: PolicyState,
    pub cancel: AtomicBool,
    /// Слово человека о себе: «я ухожу» или «я работаю». `None` — не говорил, решает таймер.
    pub presence: std::sync::Mutex<Option<machine::Presence>>,
    /// Когда движок трогали в последний раз: по этому простою он выгружается
    /// (шаги 385/398). Отдельно от `engine`, потому что вопрос «пора отпускать»
    /// задаётся, даже когда движка нет.
    pub engine_idle: std::sync::Mutex<crate::idle::Idle>,
    /// Что случилось с настоящей базой на старте. Пусто — всё в порядке.
    ///
    /// Без этого поля повреждённая база выглядела бы как «память просто пустая»:
    /// приложение переезжает на временную и молчит, а человек теряет прошлые
    /// параметры и не знает почему. Молчание тут — худший вариант из трёх.
    pub memory_note: Option<String>,
    pub memory_repair_allowed: bool,
}

pub struct AppState {
    pub inner: Arc<Inner>,
    pub log_file: String,
}

#[derive(Debug, Serialize)]
pub struct AppStatus {
    pub version: &'static str,
    pub actions: usize,
    pub domains: usize,
    pub data_loaded: bool,
    pub log_file: String,
    pub audit_file: String,
    pub tools: usize,
    pub flows: usize,
    pub profiles: usize,
    /// Проблема с базой памяти, если она была: база повреждена, работаем на
    /// временной. Пусто — всё хорошо.
    pub memory_note: Option<String>,
    pub memory_repair_allowed: bool,
}

/// Инструмент для экрана «Руки»: строка реестра + параметры + решение политики.
#[derive(Debug, Serialize)]
pub struct ToolView {
    pub registry: &'static str,
    pub title: &'static str,
    pub summary: &'static str,
    pub implementation: &'static str,
    pub params: &'static [ParamSpec],
    pub risk: String,
    pub risk_needs_human: bool,
    pub decision: String,
    pub decision_reason: String,
    pub needs_token: bool,
    /// Параметры прошлого удачного запуска: интерфейс подставляет их, а не заставляет
    /// каждый раз вводить один и тот же путь.
    pub last_params: Option<BTreeMap<String, String>>,
    /// Что даст проверка перед запуском. `None` — у этой руки нет текста команды
    /// (например, она работает системными вызовами), и тогда проверять нечего.
    pub screening: Option<Verdict>,
}

/// Операция профиля: ссылка на реестр, риск и решение политики.
#[derive(Debug, Serialize)]
pub struct ProfileOpView {
    pub name: String,
    pub registry: String,
    /// Фактический ключ строки реестра (ссылка профиля может быть короткой).
    pub resolved: String,
    pub risk: String,
    pub decision: String,
    pub decision_reason: String,
    pub needs_token: bool,
    /// Есть ли уже инструмент, который это выполняет.
    pub has_tool: bool,
}

/// Профиль приложения для экрана «Приложения».
#[derive(Debug, Serialize)]
pub struct ProfileView {
    pub slug: String,
    pub app: String,
    pub kind: String,
    pub exe: Vec<String>,
    pub ui_stack: String,
    pub version_seen: String,
    pub verified_at: String,
    pub anchors: usize,
    /// Сколько операций уже можно выполнить инструментом.
    pub executable: usize,
    pub operations: Vec<ProfileOpView>,
}

/// Шаг сценария с уже известным решением политики: интерфейс не считает риск сам.
#[derive(Debug, Serialize)]
pub struct FlowStepView {
    pub tool: String,
    pub title: String,
    pub note: String,
    pub params: BTreeMap<String, String>,
    pub risk: String,
    pub decision: String,
    pub decision_reason: String,
    pub needs_token: bool,
}

/// Сценарий для экрана «Сценарии»: шаги, входы и риск самого опасного шага.
#[derive(Debug, Serialize)]
pub struct FlowView {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub registry: String,
    pub risk: String,
    pub decision: String,
    pub decision_reason: String,
    pub needs_token: bool,
    pub inputs: Vec<FlowInput>,
    pub steps: Vec<FlowStepView>,
}

#[derive(Debug, Serialize)]
pub struct PolicyView {
    pub registry: String,
    pub risk: String,
    pub decision: String,
    pub reason: String,
    pub needs_token: bool,
}

#[derive(Debug, Serialize)]
pub struct ConfirmToken {
    pub token: u64,
    pub ttl_sec: u64,
}

fn action_for<'a>(registry: &'a Registry, key: &str) -> Option<&'a Action> {
    registry.by_key(key)
}

fn decision_of(inner: &Inner, key: &str) -> (Decision, String) {
    match action_for(&inner.registry, key) {
        Some(action) => (policy::decide(action), risk_label(action)),
        None => (
            Decision::Deny("такого действия нет в реестре"),
            "unknown".into(),
        ),
    }
}

fn risk_label(action: &Action) -> String {
    action.risk.as_str().to_string()
}

/// Проверка перед запуском для руки: текст её команды против правил `sandbox`.
/// Нет текста — нечего проверять, и это честнее, чем зелёная галочка на пустом месте.
fn screening_for(registry: &str) -> Option<Verdict> {
    tools::scripts()
        .into_iter()
        .find(|(key, _)| *key == registry)
        .map(|(_, script)| sandbox::screen_script(script))
}

fn view(inner: &Inner, spec: &'static ToolSpec) -> ToolView {
    let (decision, risk) = decision_of(inner, &spec.registry);
    let needs_human = action_for(&inner.registry, &spec.registry)
        .map(|action| action.risk.needs_human())
        .unwrap_or(true);

    ToolView {
        registry: spec.registry.as_str(),
        title: spec.title.as_str(),
        summary: spec.summary.as_str(),
        implementation: spec.implementation.as_str(),
        params: spec.params.as_slice(),
        risk,
        risk_needs_human: needs_human,
        decision: decision.as_str().to_string(),
        decision_reason: decision.reason().to_string(),
        needs_token: decision.needs_token(),
        last_params: inner.memory.last_params(&spec.registry),
        screening: screening_for(&spec.registry),
    }
}

fn profile_op_view(inner: &Inner, operation: &ProfileOperation) -> ProfileOpView {
    match profiles::resolve(&inner.registry, &operation.registry) {
        Some(action) => {
            let decision = policy::decide(action);
            let resolved = action.key();
            ProfileOpView {
                name: operation.name.clone(),
                registry: operation.registry.clone(),
                has_tool: tools::spec(&resolved).is_some(),
                resolved,
                risk: risk_label(action),
                decision: decision.as_str().to_string(),
                decision_reason: decision.reason().to_string(),
                needs_token: decision.needs_token(),
            }
        }
        // Данные разъехались — показываем это честно, а не делаем вид, что всё хорошо.
        None => ProfileOpView {
            name: operation.name.clone(),
            registry: operation.registry.clone(),
            resolved: String::new(),
            risk: "unknown".into(),
            decision: Decision::Deny("в реестре нет такой строки")
                .as_str()
                .to_string(),
            decision_reason: "в реестре нет такой строки".into(),
            needs_token: false,
            has_tool: false,
        },
    }
}

fn profile_view(inner: &Inner, profile: &ProfileSpec) -> ProfileView {
    let operations: Vec<ProfileOpView> = profile
        .operations
        .iter()
        .map(|operation| profile_op_view(inner, operation))
        .collect();

    ProfileView {
        slug: profile.slug.clone(),
        app: profile.app.clone(),
        kind: profile.kind.clone(),
        exe: profile.exe.clone(),
        ui_stack: profile.ui_stack.clone(),
        version_seen: profile.version_seen.clone(),
        verified_at: profile.verified_at.clone(),
        anchors: profile.anchors,
        executable: operations.iter().filter(|view| view.has_tool).count(),
        operations,
    }
}

fn step_view(inner: &Inner, step: &FlowStep) -> FlowStepView {
    let (decision, risk) = decision_of(inner, &step.tool);
    let title = tools::spec(&step.tool)
        .map(|spec| spec.title.clone())
        .unwrap_or_else(|| step.tool.clone());

    FlowStepView {
        tool: step.tool.clone(),
        title,
        note: step.note.clone(),
        params: step.params.clone(),
        risk,
        decision: decision.as_str().to_string(),
        decision_reason: decision.reason().to_string(),
        needs_token: decision.needs_token(),
    }
}

fn flow_view(inner: &Inner, flow: &FlowSpec) -> FlowView {
    let (decision, risk) = decision_of(inner, &flow.registry);

    FlowView {
        id: flow.id.clone(),
        title: flow.title.clone(),
        summary: flow.summary.clone(),
        registry: flow.registry.clone(),
        risk,
        decision: decision.as_str().to_string(),
        decision_reason: decision.reason().to_string(),
        needs_token: decision.needs_token(),
        inputs: flow.inputs.clone(),
        steps: flow
            .steps
            .iter()
            .map(|step| step_view(inner, step))
            .collect(),
    }
}

/// Одно событие журнала. Структура вместо восьми аргументов: порядок «риск,
/// решение, отпечаток, итог» слишком легко перепутать местами.
struct Entry<'a> {
    kind: AuditKind,
    subject: &'a str,
    risk: &'a str,
    decision: &'a str,
    fingerprint: &'a str,
    outcome: &'a str,
    duration_ms: u64,
    /// Чей профиль выполняет. `None` — профилей нет.
    author: Option<&'a str>,
}

fn audit(inner: &Inner, entry: Entry<'_>) {
    inner.audit.write(AuditEvent {
        at_ms: now_ms(),
        kind: entry.kind,
        subject: entry.subject.to_string(),
        risk: entry.risk.to_string(),
        decision: entry.decision.to_string(),
        args_fingerprint: entry.fingerprint.to_string(),
        outcome: entry.outcome.to_string(),
        duration_ms: entry.duration_ms,
        author: entry.author.unwrap_or_default().to_string(),
    });
}

/// Полный каталог действий. Вызывается один раз при старте UI.
#[tauri::command]
pub fn registry_snapshot(state: State<'_, AppState>) -> RegistrySnapshot {
    state.inner.registry.snapshot()
}

#[tauri::command]
pub fn app_status(state: State<'_, AppState>) -> AppStatus {
    AppStatus {
        version: env!("CARGO_PKG_VERSION"),
        actions: state.inner.registry.len(),
        domains: state.inner.registry.stats().domains,
        data_loaded: !state.inner.registry.is_empty(),
        log_file: state.log_file.clone(),
        audit_file: state.inner.audit.path().display().to_string(),
        tools: tools::all().len(),
        flows: flows::all().len(),
        profiles: profiles::all().len(),
        memory_note: state.inner.memory_note.clone(),
        memory_repair_allowed: state.inner.memory_repair_allowed,
    }
}

/// Инструменты, которые уже умеют работать (список — в `data/tools.json`).
/// Самопроверка: обещания, которые можно проверить машиной без человека и сети.
///
/// Только чтение и временные папки: ничего в системе не меняется. Падение одной проверки не
/// мешает остальным — список доводится до конца.
#[tauri::command]
pub async fn self_check() -> Vec<evals::Verdict> {
    tauri::async_runtime::spawn_blocking(evals::run_all)
        .await
        .unwrap_or_default()
}

/// Починить то, что назвала проверка себя, — по частям, а не переустановкой.
///
/// `repair` — имя действия, а не свобода: «перекачать модель», «переустановить
/// движок», «сбросить кеш», «пересоздать базу памяти». Всё остальное — отказ
/// со списком того, что можно: человек, набравший действие руками, должен
/// получить ответ, а не молчание.
///
/// Возвращает то, что сделано, словами, — не «ok»: после ремонта человеку
/// нужно знать, что именно изменилось.
#[tauri::command]
pub async fn repair(state: State<'_, AppState>, repair: String) -> Result<String, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || match repair.as_str() {
        "reset-data" => {
            // Кеш — временные файлы рядом с данными, а не сама папка данных:
            // журнал, память и модели остаются на месте.
            let cache = inner.base_dir.join("cache");
            match std::fs::remove_dir_all(&cache) {
                Ok(()) => Ok("кеш сброшен; журнал, память и модели не тронуты".to_string()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    Ok("кеша не было — и это не поломка".to_string())
                }
                Err(error) => Err(format!("кеш не удалился: {error}")),
            }
        }
        "rewrite-memory" => crate::memory::rebuild(&inner.base_dir)
            .map(|backup| format!("база памяти пересоздана; старая сохранена: {backup}")),
        "reinstall-engine" => {
            // Оба движка, а не «первый»: проверка себя называет движок вообще,
            // и переустановить не тот, что сломан, значит не починить ничего.
            let mut done = Vec::new();
            for kind in [crate::runtime::Kind::Llama, crate::runtime::Kind::Whisper] {
                if !crate::runtime::installed(&inner.base_dir, kind) {
                    // Ставить то, чего у человека не было, — это не ремонт.
                    continue;
                }
                match crate::runtime::reinstall(&inner.base_dir, kind) {
                    Ok(_) => done.push(format!("{}: переустановлен", kind.name())),
                    Err(error) => return Err(error),
                }
            }
            if done.is_empty() {
                return Err(
                    "движка нет: ставить его без спроса — это установка, а не ремонт. Откройте «Модели» и скачайте движок"
                        .to_string(),
                );
            }
            Ok(format!("{}; модели и память не тронуты", done.join(", ")))
        }
        "download-model" => Err(
            "это делает сам экран «Модели»: там видно размер и ход скачивания —              чинить вслепую, без процентов, было бы хуже"
                .to_string(),
        ),
        other => Err(format!(
            "неизвестный ремонт «{other}»; есть: reinstall-engine, rewrite-memory, reset-data, download-model"
        )),
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Где приложение тратит ресурсы — своими числами и с порогами (шаг 400).
///
/// Почему это нужно: «лёгкое приложение» нельзя проверить глазами. Пока всё
/// быстро, не видно, стало ли медленнее месяц назад, — поэтому число идёт
/// рядом с обещанным порогом, а «не измерили» пишется, а не прячется.
#[tauri::command]
pub fn resource_report() -> budget::BudgetReport {
    let memory = budget::memory_mb();
    let mut metrics = Vec::new();

    // Холодный старт — из засечки процесса, а не «показалось».
    match crate::timing::since_start() {
        Some(elapsed) => metrics.push(budget::Metric::with_budget(
            "старт до окна",
            elapsed.as_secs_f64(),
            "с",
            3.0,
            "засечка от запуска процесса до первого ответа окна",
        )),
        None => metrics.push(budget::Metric::unknown(
            "старт до окна",
            "с",
            "засечки нет: это сборка без замера",
        )),
    }

    // Тёплый старт (шаг 399): возврат из трея — свой порог, потому что это другая
    // работа. Холодный читает модель и строит окно; здесь окно уже есть.
    match crate::timing::since_resume() {
        Some(elapsed) => metrics.push(budget::Metric::with_budget(
            "возврат из трея",
            elapsed.as_secs_f64(),
            "с",
            crate::timing::RESUME_BUDGET_S,
            "от нажатия в трее до показа окна",
        )),
        None => metrics.push(budget::Metric::unknown(
            "возврат из трея",
            "с",
            "ещё не возвращались: окно открыто с запуска",
        )),
    }

    // Движок — отдельный процесс. Пока он запущен, «память в простое» у приложения
    // не отвечает на вопрос «сколько занято»: модель весит гигабайты, и человек,
    // увидевший 90 МБ, решил бы, что всё легко (шаг 382).
    match budget::process_mb("llama-server.exe") {
        Some(mb) => metrics.push(budget::Metric::observed(
            "движок (отдельный процесс)",
            mb,
            "МБ",
            "tasklist по имени: llama-server, не наш процесс",
        )),
        None => metrics.push(budget::Metric::unknown(
            "движок (отдельный процесс)",
            "МБ",
            "движок не запущен — и это хорошо для памяти",
        )),
    }

    match memory {
        Some(mb) => metrics.push(budget::Metric::with_budget(
            "память в простое",
            mb,
            "МБ",
            150.0,
            "tasklist: рабочий набор нашего процесса, без движка",
        )),
        None => metrics.push(budget::Metric::unknown(
            "память в простое",
            "МБ",
            "не Windows: счётчик памяти недоступен",
        )),
    }

    budget::report(metrics)
}

/// Где приложение держит свои файлы и сколько они занимают.
///
/// Только чтение: пути, размеры и честная отметка «файла ещё нет». Ничего не удаляет
/// и не «чистит» — уборка это отдельное дело с подтверждением.
#[tauri::command]
pub async fn data_places(state: State<'_, AppState>) -> Result<Vec<places::Place>, String> {
    // Обход каталогов и `metadata` — это диск, а не память: на сетевой папке
    // или при большом каталоге моделей вызов висел бы на потоке окна, и окно
    // бы не перерисовывалось (шаги 388/397).
    let base = state.inner.base_dir.clone();
    let log = std::path::PathBuf::from(&state.log_file);
    let models = state.inner.models_dir.clone();
    // Асинхронная команда с заимствованным состоянием обязана вернуть `Result`
    // (иначе Tauri не может доказать, что заимствование живёт до конца ответа).
    // Это кстати: сорвавшийся поток больше не выдаёт себя за «мест нет».
    tauri::async_runtime::spawn_blocking(move || places::all(&base, &log, &models))
        .await
        .map_err(|error| format!("места на диске не посчитались: {error}"))
}

/// Сколько занимает установка целиком: данные, модели, движки, программа (шаг 395).
///
/// Части — отдельными числами, потому что «12 ГБ» без разбивки ничего не говорит:
/// почти всё это модели, и именно их человек может убрать сам. Программа берётся
/// из текущего процесса, а не из «где-то рядом»: где лежит бинарник, знает система.
#[tauri::command]
pub async fn data_totals(state: State<'_, AppState>) -> Result<places::Totals, String> {
    let base = state.inner.base_dir.clone();
    let models = state.inner.models_dir.clone();
    let program = std::env::current_exe().ok();
    tauri::async_runtime::spawn_blocking(move || places::totals(&base, &models, program.as_deref()))
        .await
        .map_err(|error| format!("размер установки не посчитался: {error}"))
}

/// Автозапуск: включён ли, что именно запустится и чем это грозит.
///
/// Только чтение. Включение и выключение — отдельные команды, чтобы «посмотреть»
/// нельзя было перепутать с «поменять».
#[tauri::command]
pub fn autostart_status(state: State<'_, AppState>) -> autostart::Autostart {
    let target = current_exe();
    let output = autostart::reg(&autostart::query_args());
    let mut status = autostart::status(output, &target);
    if status.target.is_empty() {
        status.note = "не удалось определить путь программы: включить автозапуск нельзя".into();
    }
    let _ = &state;
    status
}

/// Список расписаний — то, что человек настроил, словами.
///
/// Без этого списка расписание «перестаёт существовать»: человек помнит, что
/// что-то включал, но не помнит что, и создаёт второе поверх первого.
///
/// Команды расписания **асинхронные**: они читают и пишут файл, а синхронная
/// команда исполняется на потоке окна — на медленном диске окно замирало бы
/// (шаги 388/397). Правило проверяется сторожем `diskOnUiThread.test.ts`;
/// чтение спрятано в модуле, поэтому сторож его не видит — и это не повод
/// оставлять команду синхронной.
#[derive(Debug, Serialize)]
pub struct ScheduleView {
    #[serde(flatten)]
    saved: schedule::store::Saved,
    when: String,
}

pub(crate) fn schedule_views(items: Vec<schedule::store::Saved>) -> Vec<ScheduleView> {
    items
        .into_iter()
        .map(|saved| ScheduleView {
            when: saved.when(),
            saved,
        })
        .collect()
}

#[tauri::command]
pub async fn schedules() -> Result<Vec<ScheduleView>, String> {
    schedule::store::load().map(schedule_views)
}

/// Добавить расписание.
///
/// Разбор фразы — в правиле (`plainSchedule`), здесь только сохранение: команда
/// получает уже проверенные «когда» и «что» и не угадывает второй раз.
#[tauri::command]
pub async fn schedule_add(
    what: String,
    cadence: String,
    minute: u32,
) -> Result<Vec<ScheduleView>, String> {
    let what = what.trim();
    if what.is_empty() {
        return Err("не сказано, что делать: расписание из пустого дела не сработает".to_string());
    }
    if minute > 1439 {
        return Err("минут в сутках 1440: 0–1439".to_string());
    }
    let id = format!("{cadence}:{minute}:{what}");
    schedule::store::add(schedule::store::Saved {
        id,
        what: what.to_string(),
        cadence,
        minute,
        paused: false,
        // Умолчание — «спрошу»: первый пропуск даёт вопрос, а не догадку о
        // том, чего человек хотел.
        policy: "ask".to_string(),
    })
    .map(schedule_views)
}

/// Пауза: поставить или снять. Одно состояние на всё приложение.
///
/// Не `async`: `State<'_, …>` — ссылка, а асинхронная команда со ссылкой
/// обязана возвращать `Result` (иначе borrow живёт дольше будущего). Команде
/// нечего ждать: одно чтение атомарного флага.
#[tauri::command]
pub fn paused(state: tauri::State<'_, crate::Paused>) -> bool {
    state.is_on()
}

#[tauri::command]
pub fn set_paused(state: tauri::State<'_, crate::Paused>, on: bool) -> bool {
    let now = crate::hold::now_ms();
    let Ok(mut pause) = state.0.lock() else {
        return state.is_on();
    };
    if pause.paused != on {
        pause.paused = on;
        pause.since_ms = if on { now } else { 0 };
        tracing::info!(paused = on, "пауза из окна");
    }
    pause.paused
}

/// Что пауза останавливает и чего не трогает — словами, для экрана.
#[tauri::command]
pub fn pause_explains() -> (Vec<&'static str>, Vec<&'static str>) {
    (crate::pause::stops(), crate::pause::keeps())
}

/// Что видно при старте: тихий ли запуск выбран и что будет при каждом
/// способе запуска (шаг 77).
#[tauri::command]
pub fn startup_status() -> serde_json::Value {
    let quiet = crate::startup::quiet_setting();
    serde_json::json!({
        "quiet": quiet,
        "rows": [
            {"how": "autostart", "window": !quiet,
             "said": if quiet { "запуск при входе: тихо в трее, подсказка один раз" }
                     else { "запуск при входе: окно, потому что тихий старт выключен" }},
            {"how": "shortcut", "window": true,
             "said": "двойной клик по ярлыку: окно всегда — иначе кажется, что программа не запустилась"},
            {"how": "firstRun", "window": true,
             "said": "первый запуск после установки: окно всегда — иначе непонятно, что установилось"},
        ],
    })
}

/// Включить или выключить тихий старт. Действует по факту чтения файла обратно.
#[tauri::command]
pub fn startup_set_quiet(quiet: bool) -> bool {
    crate::startup::set_quiet_setting(quiet)
}

/// Запомнить незавершённое дело — чтобы сон или выключение его не потеряли.
#[tauri::command]
pub async fn unfinished_set(
    state: tauri::State<'_, crate::Unfinished>,
    deed: Option<String>,
    step: u32,
    said: String,
    draft: String,
) -> Result<(), String> {
    let need = crate::session::Need {
        deed,
        step,
        said,
        draft,
    };
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "незавершённое занято другой командой".to_string())?;
    *guard = Some(need);
    Ok(())
}

/// Что осталось от прошлого раза: дело и шаг, по которому человек ответит
/// «продолжить». Пусто — ничего не осталось.
#[tauri::command]
pub async fn unfinished() -> Option<crate::session::Need> {
    crate::session::unfinished()
}

/// Ответил «продолжить» или «не надо» — забыть.
#[tauri::command]
pub async fn unfinished_forget() -> Result<(), String> {
    crate::session::forget()
}

/// Сохранить незавершённое сейчас: перед сном, а не только при выходе.
#[tauri::command]
pub async fn unfinished_save(
    state: tauri::State<'_, crate::Unfinished>,
) -> Result<crate::session::Saved, String> {
    // Из памяти, а не с диска: на диске лежит вчерашнее, и записать его поверх
    // сегодняшнего — потерять ровно то, что хотели сохранить.
    // Значение берём ДО `match`: `tauri::State` — временная ссылка на обёртку, и
    // живое заимствование в ветке не даёт ей умереть (E0597/E0277).
    // Async-команда, берущая `State<'_>`, обязана вернуть `Result`: иначе tauri
    // не может гарантировать время жизни ссылки (AsyncCommandMustReturnResult).
    let found = crate::unfinished_of(&state);
    Ok(match found {
        Some(need) => crate::session::save_now(&need),
        None => crate::session::Saved {
            allow: true,
            items: Vec::new(),
            said: "сохранять нечего: дел и фраз не было".to_string(),
        },
    })
}

/// Люди за компьютером и кто действует сейчас.
///
/// Асинхронные: читают и пишут файл, а синхронная команда исполняется на потоке
/// окна (шаги 388/397).
#[tauri::command]
pub async fn people() -> Result<people::Book, String> {
    people::load()
}

#[tauri::command]
pub async fn person_add(name: String, guest: bool) -> Result<people::Book, String> {
    people::add(&name, guest)
}

/// Выбрать имя в списке. Это не переключает память или разрешения.
#[tauri::command]
pub async fn person_switch(id: String) -> Result<people::Book, String> {
    people::switch(&id)
}

#[tauri::command]
pub async fn person_remove(id: String) -> Result<people::Book, String> {
    people::remove(&id)
}

/// Есть ли рядом файл предыдущей версии — и чем он подтверждён.
///
/// Откат без сети работает только если файл **лежит рядом**: «на сервере» — это
/// не откат, а вторая загрузка, и в самолёте она не работает. Поэтому команда
/// смотрит на диск, а не обещает.
#[derive(Debug, Serialize)]
pub struct RollbackFile {
    /// Имя файла рядом (пусто — не нашли).
    pub file: String,
    /// Размер: 0 — файла нет; больше нуля — видно, что он цел.
    pub bytes: u64,
    /// Где искали: человеку нужно знать, куда положить файл, если его нет.
    pub looked_in: String,
}

/// Найти файл предыдущей версии рядом с программой.
///
/// Ищем `*.old` и `zshelper-<версия>.exe` в папке программы: имя с версией —
/// единственный способ сказать «вернуть версию 1.9», не гадая.
///
/// Команда **асинхронная**: она обходит каталог, а синхронная команда исполняется
/// на потоке окна — на медленном диске окно замирало бы (шаги 388/397).
#[tauri::command]
pub async fn rollback_file() -> RollbackFile {
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe
        .parent()
        .map(|path| path.to_path_buf())
        .unwrap_or_default();
    let looked_in = if dir.as_os_str().is_empty() {
        "папка программы не определилась".to_string()
    } else {
        dir.display().to_string()
    };

    let mut found = RollbackFile {
        file: String::new(),
        bytes: 0,
        looked_in,
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        // Только исполняемые файлы прошлых версий: `.bak` данных — не версия.
        if !(lower.ends_with(".exe.old")
            || lower.ends_with(".old")
            || (lower.starts_with("zshelper-") && lower.ends_with(".exe")))
        {
            continue;
        }
        // Не текущий файл: он тоже подходит под «zshelper-…exe».
        if let (Ok(current), Ok(candidate)) = (
            std::fs::canonicalize(&exe),
            std::fs::canonicalize(entry.path()),
        ) {
            if current == candidate {
                continue;
            }
        }
        let bytes = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        if bytes > 0 {
            found.file = name;
            found.bytes = bytes;
            break;
        }
    }
    found
}

/// Правила «когда …, тогда …».
#[tauri::command]
pub async fn when_then_rules() -> Result<Vec<schedule::when_then::Saved>, String> {
    schedule::when_then::load()
}

/// Добавить правило. Разбор фразы — в правиле (`whenThen.parse`), здесь только
/// сохранение уже проверенного: команда не угадывает второй раз.
#[tauri::command]
pub async fn when_then_add(
    kind: String,
    when: String,
    then: String,
    risky: bool,
) -> Result<Vec<schedule::when_then::Saved>, String> {
    let then = then.trim();
    if then.is_empty() {
        return Err("действие не названо: «тогда» без действия ничего не делает".to_string());
    }
    let id = format!("{kind}:{when}:{then}");
    schedule::when_then::add(schedule::when_then::Saved {
        id,
        kind,
        when: when.trim().to_string(),
        then: then.to_string(),
        risky,
        on: true,
        fired: 0,
    })
}

/// Выключить или включить правило, не удаляя его.
#[tauri::command]
pub async fn when_then_set_on(
    id: String,
    on: bool,
) -> Result<Vec<schedule::when_then::Saved>, String> {
    schedule::when_then::set_on(&id, on)
}

#[tauri::command]
pub async fn when_then_remove(id: String) -> Result<Vec<schedule::when_then::Saved>, String> {
    schedule::when_then::remove(&id)
}

/// Что делать с пропущенным запуском — выбор у конкретного правила.
#[tauri::command]
pub async fn schedule_policy(id: String, policy: String) -> Result<Vec<ScheduleView>, String> {
    schedule::store::set_policy(&id, &policy).map(schedule_views)
}

/// Пауза и продолжение.
#[tauri::command]
pub async fn schedule_pause(id: String, paused: bool) -> Result<Vec<ScheduleView>, String> {
    schedule::store::set_paused(&id, paused).map(schedule_views)
}

/// Отменить расписание. Возвращается новый список: экран показывает его же, а не
/// догадку о том, что получилось.
#[tauri::command]
pub async fn schedule_remove(id: String) -> Result<Vec<ScheduleView>, String> {
    schedule::store::remove(&id).map(schedule_views)
}

/// Какая горячая клавиша действует.
///
/// `known = false` — не «свободна», а «проверить не удалось»: занятость чужими
/// программами без системного вызова не узнать, и это честно называется, а не
/// выдаётся за проверку.
#[tauri::command]
pub fn hotkey_current() -> hotkey::HotkeyView {
    hotkey::view(
        false,
        "занятость чужих программ Windows не показывает: проверяется только при назначении",
    )
}

/// Назначить горячую клавишу.
///
/// Проверка идёт **до** сохранения: новая регистрируется первой, и только если
/// Windows её отдала — снимается прежняя. При отказе прежняя остаётся работать,
/// а человек получает причину, а не «не получилось».
#[tauri::command]
pub fn hotkey_assign(app: AppHandle, spec: String) -> Result<hotkey::HotkeyView, String> {
    hotkey::apply(&app, &spec)
}

/// Включить автозапуск текущего пользователя. Без прав администратора.
#[tauri::command]
pub fn autostart_enable() -> Result<autostart::Autostart, String> {
    let target = current_exe();
    if target.is_empty() {
        return Err("не удалось определить путь программы".to_string());
    }
    autostart::reg(&autostart::add_args(&target))?;
    // Возвращаем состояние, прочитанное заново: обещать «включено» по факту
    // успешной команды — то же самое, что верить себе на слово.
    let status = autostart::status(autostart::reg(&autostart::query_args()), &target);
    if !status.enabled {
        return Err("запись не появилась в реестре — включить не удалось".to_string());
    }
    Ok(status)
}

/// Выключить автозапуск. Отсутствие записи — не ошибка: цель уже достигнута.
#[tauri::command]
pub fn autostart_disable() -> Result<autostart::Autostart, String> {
    let target = current_exe();
    let removed = autostart::reg(&autostart::delete_args());
    let status = autostart::status(autostart::reg(&autostart::query_args()), &target);
    if status.enabled {
        return Err(match removed {
            Ok(_) => "запись всё ещё в реестре — выключить не удалось".to_string(),
            Err(error) => error,
        });
    }
    Ok(status)
}

/// Путь к запущенному исполняемому файлу. В тестовой сборке его может не быть —
/// тогда пустая строка, и это честнее выдуманного пути.
fn current_exe() -> String {
    std::env::current_exe()
        .map(|path| path.display().to_string())
        .unwrap_or_default()
}

/// Что можно откатить за текущую сессию. Ничего не меняет: это взгляд, а не действие.
#[derive(Debug, Clone, serde::Serialize)]
pub struct UndoPreview {
    pub session: String,
    pub steps: Vec<undo::Step>,
    /// Чего откат не умеет — прямо, рядом со списком, а не в документации.
    pub note: String,
}

#[tauri::command]
pub fn undo_report() -> Result<UndoPreview, String> {
    let journal = undo::current()
        .ok_or("журнал отката не открыт: это режим без папки приложения — откатывать нечего")?;
    let steps = undo::plan(&journal.undoable(), journal.session(), |path| {
        std::path::Path::new(path).exists()
    });
    Ok(UndoPreview {
        session: journal.session().to_string(),
        steps,
        note: undo::NOTE.to_string(),
    })
}

/// Откатить дела текущей сессии — в обратном порядке, с проверкой до и после шага.
#[tauri::command]
pub fn undo_apply() -> Result<undo::Report, String> {
    let journal = undo::current()
        .ok_or("журнал отката не открыт: это режим без папки приложения — откатывать нечего")?;
    Ok(undo::undo_session(journal))
}

#[tauri::command]
pub fn list_tools(state: State<'_, AppState>) -> Vec<ToolView> {
    tools::all()
        .iter()
        .map(|spec| view(&state.inner, spec))
        .collect()
}

/// Поиск по реестру: что приложение может сделать по этой фразе.
///
/// Модели здесь нет — только сопоставление слов (`planner`). Ответ честный: у каждого
/// найденного действия видно решение политики и то, есть ли уже инструмент.
#[tauri::command]
pub fn plan_for(state: State<'_, AppState>, query: String, limit: usize) -> Vec<PlanItem> {
    planner::plan(&state.inner.registry, &query, limit.clamp(1, 50))
}

/// Просьба написать черновик новой руки для строки реестра `key`.
///
/// Черновик — это **текст**. Он сохраняется, показывается человеку и не исполняется: у него
/// нет пути к запуску ни в плане, ни в руках. Фильтр отсеивает очевидно недопустимое, но
/// безопасность он не гарантирует, и притворяться иначе было бы худшим из обманов.
#[tauri::command]
pub async fn draft_hand(state: State<'_, AppState>, key: String) -> Result<hand::Draft, String> {
    let inner = state.inner.clone();

    let action = inner
        .registry
        .by_key(&key)
        .ok_or_else(|| format!("такой строки нет в реестре: {key}"))?;
    let example = action.example.clone();
    let implementation = action.implementation.join(", ");

    // Обращение к движку — это и есть жизнь: простой, на который мы смотрим,
    // должен считаться от него, а не от запуска.
    touch_engine(&state);
    let port = match inner.engine.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(server) => server.port(),
            None => {
                return Err("движок не запущен: черновик руки не написан. Это не отказ писать руку — некому спросить модель. Установленный движок запускает фраза на экране «Голос». Экран «Модели» не нужен".to_string())
            }
        },
        Err(_) => return Err("движок не под контролем приложения: перезапустите его".to_string()),
    };

    let prompt = hand::prompt(&example, &example, &implementation);
    let body = llm::chat_body(&prompt, "local");
    let answered =
        tauri::async_runtime::spawn_blocking(move || llm::ask(port, &body, llm::TIMEOUT))
            .await
            .map_err(|error| format!("разговор с моделью не выполнился: {error}"))??;

    // Рука не в реестре — значит `call` тут невозможен; принимаем только `hand`.
    match intent::parse(&answered, &[]) {
        Ok(intent::Proposal::Hand { goal, code, why }) => {
            let draft = hand::accept(&key, &goal, &code, &why, now_ms() as u64)?;
            hand::save(&inner.memory, &draft)?;
            Ok(draft)
        }
        Ok(intent::Proposal::Refuse { reason }) => Err(format!("модель отказалась: {reason}")),
        Ok(other) => Err(format!(
            "ожидался черновик руки, а пришло другое: {other:?}"
        )),
        Err(_) => Err(format!(
            "ответ модели не разобрался: {}",
            truncate_words(&answered)
        )),
    }
}

/// Проба черновика в клетке: запустить и показать отчёт.
///
/// Проба **не делает черновик умением**: она только отвечает на вопрос «что он делает».
/// Если клетка не открылась, отчёт говорит это прямо, и запуска не будет: чужой текст без
/// забора не исполняется — ровно для этого клетка и писалась.
#[tauri::command]
pub async fn trial_hand(state: State<'_, AppState>, key: String) -> Result<trial::Report, String> {
    let inner = state.inner.clone();
    let draft = hand::get(&inner.memory, &key)
        .ok_or_else(|| format!("черновика для этой строки нет: {key}"))?;

    let dir = inner.base_dir.join("trial");
    std::fs::create_dir_all(&dir).map_err(|error| format!("папка пробы: {error}"))?;

    let started = now_ms() as u64;
    let code = draft.code.clone();
    let report =
        tauri::async_runtime::spawn_blocking(move || trial::run(&key, &code, &dir, started))
            .await
            .map_err(|error| format!("проба не выполнилась: {error}"))?;

    trial::save(&inner.memory, &report)?;
    Ok(report)
}

/// Принять проверенный черновик в привнесённые руки.
///
/// Это явное действие человека: черновик уже прочитан, проба пройдена. Привнесённая рука
/// **отделена** от встроенных: она не подменяет их и исполняется только там, где встроенной
/// руки нет, — кнопкой человека или шагом плана, который он подтвердил. Всегда в клетке.
#[tauri::command]
pub fn adopt_hand(
    state: State<'_, AppState>,
    key: String,
    title: String,
) -> Result<custom::CustomHand, String> {
    let risk = state
        .inner
        .registry
        .by_key(&key)
        .map(|action| action.risk.as_str().to_string())
        .ok_or_else(|| format!("такой строки нет в реестре: {key}"))?;

    custom::adopt(&state.inner.memory, &key, &title, &risk, now_ms() as u64)
}

/// Привнесённые руки: добавленные человеком на его машине, отдельно от встроенных.
#[tauri::command]
pub fn custom_hands(state: State<'_, AppState>) -> Result<Vec<custom::CustomHand>, String> {
    custom::all(&state.inner.memory)
}

/// Убрать привнесённую руку.
#[tauri::command]
pub fn remove_custom_hand(state: State<'_, AppState>, key: String) -> Result<(), String> {
    custom::forget(&state.inner.memory, key.trim())
}

/// Ручной запуск своей руки. Только в клетке, только с отчётом.
///
/// Путь устроен так, что обойти клетку нельзя: не открылась — отказ, а не «запуск без
/// забора». Второй путь — шаг подтверждённого плана (`custom::step`), и он тоже идёт через
/// клетку; разница только в том, кто нажал: человек здесь и сейчас или он же раньше,
/// когда подтверждал план.
#[tauri::command]
pub async fn run_custom_hand(
    state: State<'_, AppState>,
    key: String,
) -> Result<trial::Report, String> {
    let inner = state.inner.clone();
    let hand = custom::get(&inner.memory, &key)
        .ok_or_else(|| format!("такой привнесённой руки нет: {key}"))?;

    // Фильтр проверяет ещё раз: код руки мог быть изменён в памяти руками.
    let found = hand::scan(&hand.code);
    if !found.is_empty() {
        return Err(format!(
            "в скрипте руки есть то, чего нельзя: {}",
            found.join("; ")
        ));
    }

    let dir = inner.base_dir.join("trial");
    std::fs::create_dir_all(&dir).map_err(|error| format!("папка запуска: {error}"))?;

    // Ключ отчёта считаем до запуска: в поток уходит своя копия, а не ссылка на живое имя.
    let prefix = trial::run_key(&key);
    let started = now_ms() as u64;
    let code = hand.code.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        trial::run_required(&key, &code, &dir, started)
    })
    .await
    .map_err(|error| format!("запуск не выполнился: {error}"))??;

    trial::save_as(&inner.memory, &prefix, &report)?;
    Ok(report)
}

/// Последний запуск своей руки. `None` — не запускали.
#[tauri::command]
pub fn custom_run_report(state: State<'_, AppState>, key: String) -> Option<trial::Report> {
    let prefix = trial::run_key(&key);
    trial::get_as(&state.inner.memory, &prefix, &key)
}

/// Последний отчёт о пробе для этой строки. Есть — значит, уже пробовали.
#[tauri::command]
pub fn trial_report(state: State<'_, AppState>, key: String) -> Option<trial::Report> {
    trial::get(&state.inner.memory, &key)
}

/// Черновики рук, свежие сверху. Ничего не запускают.
#[tauri::command]
pub fn hand_drafts(state: State<'_, AppState>) -> Vec<hand::Draft> {
    hand::all(&state.inner.memory)
}

/// Забыть черновик: человек прочитал и не хочет его держать.
#[tauri::command]
pub fn forget_hand(state: State<'_, AppState>, key: String) -> Result<(), String> {
    hand::forget(&state.inner.memory, key.trim())
}

/// Первые слова ответа модели — чтобы ошибка что-то объясняла, а не была пустой.
fn truncate_words(text: &str) -> String {
    let clean = text.replace(['\n', '\r'], " ");
    let trimmed = clean.trim();
    let cut: String = trimmed.chars().take(200).collect();
    if trimmed.chars().count() > 200 {
        format!("{cut}…")
    } else {
        cut
    }
}

/// Что модель предлагает сделать. Не выполнено и не подтверждено: решает человек.
#[derive(Debug, Serialize)]
pub struct Thought {
    /// Вопрос, который ушёл модели. Показывается целиком — без «доверьтесь нам».
    pub prompt: String,
    /// Что она ответила словами, до разбора. Видно, если разбор не удался.
    pub answer: String,
    /// Разобранное предложение. `None` — ответ не разобрался, и тогда `problem` говорит почему.
    pub proposal: Option<intent::Proposal>,
    /// План из предложения `call`, уже проведённый через политику, вопросы и подтверждения.
    /// `None` — плана нет: рука только описана, либо модель выбрала не то.
    pub plan: Option<PlanCheck>,
    /// Задача на обучение из предложения `learn`: записана в память и переживёт перезапуск.
    /// `None` — учиться не по чему (цель уже умеем или её нет в реестре).
    pub learning: Option<Learning>,
    /// Дела из разложения или продолжения: каждое пойдёт своим путём. Это предложение, а
    /// не разрешение — в очередь их ставит человек (или очередь по цели), и подтверждения
    /// остаются на местах.
    pub deeds: Option<Vec<String>>,
    pub problem: Option<String>,
}

/// Сколько кусков ответа уходит интерфейсу. Первые предложения нужны раньше всех,
/// а хвост длинного рассказа — не нужен: человек ждёт действие, а не лекцию.
const STREAM_PIECES: usize = 40;

/// Сказать ответ по кускам, пока он ещё пишется.
///
/// Почему отдельной командой, а не флагом `think`: это **нарочно** другой разговор.
/// Здесь движок просят говорить потоком и отдают интерфейсу границы фраз по мере
/// прихода. Разбор в намерение остаётся за `think`: он ждёт закрывающую скобку JSON,
/// то есть весь ответ. Отсюда два шага — «сказать раньше» и «понять целиком», — и
/// первый звук приходит от первого.
///
/// Границы, за которые команда не выходит: она ничего не выполняет, не планирует и
/// не пишет в память. Её результат — тот же текст, что вернул бы `think`, плюс
/// события `think://piece` по границам фраз.
#[tauri::command]
pub async fn think_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
) -> Result<String, String> {
    let inner = state.inner.clone();

    touch_engine(&state);
    let port = match inner.engine.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(server) => server.port(),
            None => {
                return Err("движок не запущен: если файлы уже на диске, фраза запустит движок сама. Скачивание само не начинается — кнопка на карточке готовности. Экран «Модели» не нужен".to_string())
            }
        },
        Err(_) => return Err("движок не под контролем приложения: перезапустите его".to_string()),
    };

    let body = llm::chat_body_with(&query, "local", true);
    let sent = Arc::new(std::sync::atomic::AtomicUsize::new(0));

    let sender = app.clone();
    let answered = tauri::async_runtime::spawn_blocking(move || {
        let count = sent;
        let mut collected = String::new();
        // Накопитель на весь поток: фраза может прийти по частям, и решать по
        // одной дельте значит рвать речь (шаг 79).
        let mut sentences = crate::sentences::Sentences::new();
        let outcome = llm::post_lines(port, llm::CHAT_PATH, &body, llm::TIMEOUT, |line| {
            let (delta, error) = llm::stream_delta(line);

            // Собираем всё, что сказала модель: `post_lines` отдаёт строки SSE,
            // а не текст. Склейка — там же, где разбор, чтобы «сказанное» и
            // «возвращённое» не разошлись.
            if let Some(delta) = delta {
                collected.push_str(&delta);

                // Событие на каждый токен — тысячи событий в секунду, и это не
                // «плавность», а лишняя работа. Отдаём по границам **фраз**, а
                // не дельт: дельта может содержать два предложения (тогда
                // первое терялось) или кончаться на «т.е.» (тогда звучал
                // обрывок). Правило то же, что в `firstWords`: произносим
                // только законченное.
                if let Some(sentence) = sentences.push(&delta) {
                    if count.fetch_add(1, std::sync::atomic::Ordering::Relaxed) < STREAM_PIECES {
                        let _ = sender.emit("think://piece", sentence);
                    }
                }
            }

            // Отказ посреди потока — причина, а не «пустой кусок»: пусть человек
            // узнает её сразу, а не решит, что приложение зависло.
            match error {
                Some(error) => Err(error),
                None => Ok(()),
            }
        });

        // Поток кончился, а остаток не кончался точкой — договариваем его.
        // Иначе короткий ответ без точки не прозвучал бы вовсе, а человек
        // услышал бы тишину после «смотрю».
        if let Some(rest) = sentences.flush() {
            if count.fetch_add(1, std::sync::atomic::Ordering::Relaxed) < STREAM_PIECES {
                let _ = sender.emit("think://piece", rest);
            }
        }

        outcome.map(|_| collected)
    })
    .await
    .map_err(|error| format!("разговор с моделью не выполнился: {error}"))??;

    let answered = answered.trim().to_string();
    if answered.is_empty() {
        return Err("модель закрыла поток, не сказав ни слова".to_string());
    }

    Ok(answered)
}

/// Последние `want` строк журнала.
///
/// Читаем весь файл: журнал пишется с ограничением, и «прочитать хвост файла»
/// на Windows требует позиционирования, которое ради нескольких сот строк не
/// окупается. Зато ошибка чтения — не повод падать: пакет без журнала полезнее,
/// чем «диагностика не собралась».
fn tail_of(path: std::path::PathBuf, want: usize) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let all: Vec<&str> = text.lines().collect();
    let from = all.len().saturating_sub(want);
    all[from..].iter().map(|line| line.to_string()).collect()
}

/// Диагностический пакет для просмотра перед отправкой (шаг 148 плана).
///
/// Команда только собирает текст и ничего не отправляет: сеть здесь ни при чём,
/// и человек сначала читает, что именно уедет. Возвращается и то, что вычищено, —
/// иначе «мы всё почистили» пришлось бы принимать на веру.
#[tauri::command]
pub async fn diagnostics_pack(
    state: State<'_, AppState>,
    lines: Option<usize>,
) -> Result<diagnostics::Pack, String> {
    // Чтение хвоста журнала — диск: до двух тысяч строк, и на медленном диске
    // это заметно. Поток окна на это время не занимаем (шаги 388/397).
    let log_file = std::path::PathBuf::from(&state.log_file);
    let actions = state.inner.registry.stats().actions;
    // Пустой пакет вместо отказа был бы хуже: человек решил бы, что в журнале
    // ничего нет, а не что сборка не удалась.
    tauri::async_runtime::spawn_blocking(move || diagnostics_pack_now(log_file, actions, lines))
        .await
        .map_err(|error| format!("пакет диагностики не собрался: {error}"))
}

/// Сборка пакета диагностики — без потока окна, чтобы её можно было позвать
/// из `spawn_blocking` и проверить тестом.
fn diagnostics_pack_now(
    log_file: std::path::PathBuf,
    actions: usize,
    lines: Option<usize>,
) -> diagnostics::Pack {
    // Предел по умолчанию: 300 строк журнала — это обычно последние несколько
    // минут, то есть ровно то, что нужно для разбора. Весь журнал за неделю
    // человек не прочитает, а отправит.
    let want = lines.unwrap_or(300).min(2000);
    let log = tail_of(log_file, want);

    let head = vec![
        format!("приложение: {}", env!("CARGO_PKG_VERSION")),
        format!("система: {}", diagnostics::platform()),
        format!("инструментов: {actions}"),
    ];

    diagnostics::pack(&head, &log)
}

/// Список резервных копий памяти: что можно вернуть.
///
/// Только чтение. Каждая копия проверяется на целостность: показывать в списке
/// «годные» и «есть, но битая» одним списком — значит предложить человеку
/// восстановление, которое не сработает.
#[tauri::command]
pub fn memory_backups(state: State<'_, AppState>) -> Vec<backup::Listed> {
    backup::listed(&backup::dir(&state.inner.base_dir))
}

/// Вернуть память из копии.
///
/// Это замена файла, поэтому команда требует явного `confirm` со стороны
/// интерфейса: без него возвращается отказ, а не «ну ладно, раз нажали».
/// Текущая база перед заменой тоже копируется — откат должен быть обратим.
#[tauri::command]
pub async fn memory_restore(
    state: State<'_, AppState>,
    file: String,
    confirm: bool,
) -> Result<backup::Restored, String> {
    if !confirm {
        return Err("восстановление заменяет файл памяти: нужно явное подтверждение".to_string());
    }

    let base = state.inner.base_dir.clone();
    tauri::async_runtime::spawn_blocking(move || backup::restore(&base, &file))
        .await
        .map_err(|error| format!("восстановление не выполнилось: {error}"))?
}

/// Сказать человеку словами — без JSON, без плана, без действий.
///
/// Отдельная команда, потому что это **другой разговор**: `think` просит у модели
/// намерение (`{"kind":…}`), и произносить его вслух нельзя. Здесь промпт требует
/// обычный текст. Модуль ничего не выполняет: результат — фраза для голоса.
///
/// Ошибки разделены, как и везде: «движок не запущен» — это не «модель молчит».
#[tauri::command]
pub async fn say(state: State<'_, AppState>, question: String) -> Result<String, String> {
    let inner = state.inner.clone();

    touch_engine(&state);
    let port = match inner.engine.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(server) => server.port(),
            None => {
                return Err("движок не запущен: сказать словами некому. Фраза на экране «Голос» запустит движок сама, если файлы уже на диске".to_string())
            }
        },
        Err(_) => return Err("движок не под контролем приложения: перезапустите его".to_string()),
    };

    let prompt = crate::reply::prompt(&question);
    let body = llm::chat_body(&prompt, "local");
    let answered =
        tauri::async_runtime::spawn_blocking(move || llm::ask(port, &body, llm::TIMEOUT))
            .await
            .map_err(|error| format!("разговор с моделью не выполнился: {error}"))??;

    // Модель, которую просили «не пиши JSON», иногда всё равно его пишет. Такой
    // ответ не произносится: ошибка честнее, чем «фигурная скобка kind».
    crate::reply::speakable(&answered)
}

/// Ответы для модели: при сбое нельзя молча отправить неполный контекст.
/// Сообщение без содержимого памяти также узнаётся экраном при обработке отказа.
pub(crate) fn model_memory_facts(memory: &Memory) -> Result<Vec<(String, String)>, String> {
    let facts = memory.checked_facts_with_prefix("вопрос:").map_err(|_| {
        "не удалось прочитать ответы из памяти для модели; вопрос модели не отправлен. Повторите попытку".to_string()
    })?;
    Ok(facts.into_iter().take(intent::MAX_FACTS).collect())
}

/// Спросить модель, что делать. Ничего не выполняет.
///
/// Ошибки разделены: «движок не запущен» (надо запустить), «движок не отвечает» (умер),
/// «ответ не разобрался» (модель сказала ерунду). Смешивать их в одно «не получилось»
/// значит отнять у человека единственную подсказку.
#[tauri::command]
pub async fn think(
    state: State<'_, AppState>,
    query: String,
    around: Option<intent::Around>,
) -> Result<Thought, String> {
    let inner = state.inner.clone();

    touch_engine(&state);
    let port = match inner.engine.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(server) => server.port(),
            None => {
                return Err("движок не запущен: если файлы уже на диске, фраза запустит движок сама. Скачивание само не начинается — кнопка на карточке готовности. Экран «Модели» не нужен".to_string())
            }
        },
        Err(_) => return Err("движок не под контролем приложения: перезапустите его".to_string()),
    };

    let found = planner::plan(&inner.registry, &query, intent::MAX_CANDIDATES);
    let facts = model_memory_facts(&inner.memory)?;
    let prompt = intent::prompt(&query, around.as_ref(), &facts, &intent::candidates(&found));

    // Разговор блокирующий: ждать модель надо вне потока интерфейса, иначе окно замрёт.
    let body = llm::chat_body(&prompt, "local");
    let answered =
        tauri::async_runtime::spawn_blocking(move || llm::ask(port, &body, llm::TIMEOUT))
            .await
            .map_err(|error| format!("разговор с моделью не выполнился: {error}"))??;

    let known = found
        .iter()
        .map(|item| item.key.clone())
        .collect::<Vec<_>>();

    Ok(match intent::parse(&answered, &known) {
        Ok(proposal) => {
            // Выбор модели не идёт в обход: тот же план, те же проверки, те же вопросы и
            // то же подтверждение, что и у найденного по словам.
            let plan = match &proposal {
                intent::Proposal::Call {
                    registry,
                    params,
                    why,
                } => plan::chosen(&query, registry, params.clone(), &inner.registry, why).map(
                    |plan| PlanCheck {
                        problems: plan::check(&plan, &inner.registry),
                        gates: plan::gate_plan(&plan, &inner.registry, &[]),
                        questions: plan::questions(&plan, &inner.registry),
                        plan: Some(plan),
                    },
                ),
                intent::Proposal::Chain { goal, steps, why } => {
                    // Цепочка — тот же план: те же проверки, те же вопросы, то же
                    // подтверждение на каждом шаге. Никакого «модель собрала цепочку,
                    // значит можно».
                    let pairs = steps
                        .iter()
                        .map(|step| (step.registry.clone(), step.params.clone(), step.why.clone()))
                        .collect::<Vec<_>>();

                    plan::chain(goal, &pairs, &inner.registry, why).map(|plan| PlanCheck {
                        problems: plan::check(&plan, &inner.registry),
                        gates: plan::gate_plan(&plan, &inner.registry, &[]),
                        questions: plan::questions(&plan, &inner.registry),
                        plan: Some(plan),
                    })
                }
                _ => None,
            };

            // «Надо научиться» — это не фраза в воздух: просьба записывается так же, как
            // любая другая, и повтор поднимает её в очереди.
            let learning = match &proposal {
                intent::Proposal::Learn { goal, .. } => learn::request_for_goal(
                    &inner.memory,
                    &inner.registry,
                    goal,
                    &query,
                    now_ms() as u64,
                ),
                _ => None,
            };

            let deeds = match &proposal {
                // Разложение и продолжение оба дают дела словами — очередь берёт их отсюда.
                intent::Proposal::Split { deeds, .. } => Some(deeds.clone()),
                intent::Proposal::Next { deeds, done, .. } if !*done => Some(deeds.clone()),
                _ => None,
            };

            Thought {
                prompt,
                answer: answered,
                proposal: Some(proposal),
                plan,
                learning,
                deeds,
                problem: None,
            }
        }
        // Ответ есть, но не разобрался — это не ошибка команды: показать его человеку
        // полезнее, чем спрятать за «не получилось».
        Err(error) => Thought {
            prompt,
            answer: answered,
            proposal: None,
            plan: None,
            learning: None,
            deeds: None,
            problem: Some(error.to_string()),
        },
    })
}

/// Что мы спросим у модели по этой фразе.
///
/// Это не ответ модели и не выполнение: команда собирает вопрос — задачу, окно перед
/// человеком, память фактов и найденные руки. Нужна, чтобы разговор с моделью был виден
/// целиком, а не прятался в логах. Модели нет — вопрос всё равно есть.
#[tauri::command]
pub fn model_prompt(
    state: State<'_, AppState>,
    query: String,
    around: Option<intent::Around>,
) -> Result<String, String> {
    let inner = &state.inner;
    let found = planner::plan(&inner.registry, &query, intent::MAX_CANDIDATES);
    let facts = model_memory_facts(&inner.memory)?;

    Ok(intent::prompt(
        &query,
        around.as_ref(),
        &facts,
        &intent::candidates(&found),
    ))
}

/// Что лежит в папке моделей.
///
/// `error` заполняется, если папку не прочитать: «моделей нет» и «папки нет» — разные
/// вещи, и интерфейс обязан их различать, а не показывать пустой список в обоих случаях.
#[derive(Debug, Serialize)]
pub struct ModelsView {
    pub dir: String,
    pub items: Vec<ModelFile>,
    pub error: Option<String>,
    /// Сколько всего занимают модели в папке.
    pub total_bytes: u64,
    /// Свободно на этом диске. `None` — спросить не удалось; выдумывать число нельзя.
    pub free_bytes: Option<u64>,
}

/// Список `.gguf` в папке моделей. Ничего не скачивает и не запускает — только читает
/// заголовки, поэтому вызывать можно сколько угодно.
#[tauri::command]
pub fn list_models(state: State<'_, AppState>) -> ModelsView {
    let dir = &state.inner.models_dir;
    match models::scan(dir) {
        Ok(mut items) => {
            // Известный хеш берётся из памяти: чтение папки про память ничего не знает.
            for item in &mut items {
                item.hash = state.inner.memory.fact(&models::hash_key(&item.name));
            }
            ModelsView {
                dir: dir.display().to_string(),
                total_bytes: models::total_bytes(&items),
                free_bytes: models::free_space(dir),
                items,
                error: None,
            }
        }
        Err(error) => ModelsView {
            dir: dir.display().to_string(),
            items: Vec::new(),
            total_bytes: 0,
            free_bytes: models::free_space(dir),
            error: Some(error),
        },
    }
}

/// Сверяет хеш файла модели с тем, что помнит приложение.
///
/// Чтение гигабайтного файла идёт в отдельном потоке: интерфейс не должен
/// замирать на несколько секунд из-за проверки.
#[tauri::command]
pub async fn verify_model(
    state: State<'_, AppState>,
    name: String,
) -> Result<models::HashCheck, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        models::verify(&inner.models_dir, &name, &inner.memory)
    })
    .await
    .map_err(|error| format!("проверка не выполнилась: {error}"))?
}

/// Скачивает файл модели по ссылке: `.part` → sha256 → переименование.
///
/// Ссылку даёт человек, а не приложение: выдуманный адрес — это не «удобство», а
/// скачанный мусор с правильным именем. `sha256` необязателен; если он задан и не
/// сошёлся, файл не появится вовсе. Для pinned-модели из каталога первого запуска
/// размер известен, поэтому место на диске проверяется до скачивания.
#[tauri::command]
pub async fn download_model(
    state: State<'_, AppState>,
    url: String,
    name: String,
    sha256: Option<String>,
) -> Result<Downloaded, String> {
    let inner = state.inner.clone();
    let run = inner.memory.start_run("download", &name).ok();

    // Для pinned-моделей из каталога первого запуска размер известен, поэтому
    // место на диске проверяется до скачивания. Обе модели: разговора и распознавания.
    let catalog = readiness::catalog();
    let expected_bytes = [(&catalog.model.url, &catalog.model.file, catalog.model.bytes)]
        .into_iter()
        .chain([(
            &catalog.whisper_model.url,
            &catalog.whisper_model.file,
            catalog.whisper_model.bytes,
        )])
        .find(|(pinned_url, pinned_name, _)| url == **pinned_url && name == **pinned_name)
        .map(|(_, _, bytes)| bytes);

    let result = tauri::async_runtime::spawn_blocking(move || {
        download::download_sized(
            &inner.models_dir,
            &name,
            &url,
            sha256.as_deref(),
            expected_bytes,
            download::MAX_MODEL_BYTES,
            &inner.memory,
        )
    })
    .await
    .map_err(|error| format!("скачивание не выполнилось: {error}"))?;

    if let Some(run) = run {
        let outcome = if result.is_ok() { "ok" } else { "failed" };
        let _ = state.inner.memory.finish_run(run, outcome);
    }

    result
}

/// Отменяет текущее скачивание: процесс curl убивается, `.part` убирается.
/// Скачивания нет — не ошибка: цель уже достигнута.
#[tauri::command]
pub fn cancel_download() {
    download::request_cancel();
}

/// Сколько байт уже скачано в `<имя>.part`. `None` — скачивания нет.
/// Имя проверяется как имя файла, а не путь: папку выбирает приложение.
#[tauri::command]
pub fn download_progress(state: State<'_, AppState>, name: String) -> Option<u64> {
    if name.is_empty() || name.contains(['/', '\\', ':', '\0']) || name.contains("..") {
        return None;
    }
    download::progress(&state.inner.models_dir, &name)
        .or_else(|| download::progress(&state.inner.base_dir.join("sidecars"), &name))
}

/// Все сетевые адреса приложения — для экрана «Модели», списком.
///
/// Отдельная команда, а не поле в `readiness_status`: статус тяжёлый (смотрит
/// диск, запущенный движок, место), а список адресов — константа из каталога.
/// Человек должен уметь увидеть его мгновенно, не дожидаясь опроса диска.
#[tauri::command]
pub fn network_addresses() -> Vec<readiness::NetworkAddress> {
    readiness::network_addresses()
}

/// Починить повреждённую память из лучшей копии — одной кнопкой (шаг 349).
///
/// Отличие от `memory_restore`: там человек выбирает копию и подтверждает, тут
/// беда уже случилась и выбора нет — «память не открылась». Поэтому копия
/// выбирается сама: **самая свежая из годных**, и годность проверяется тем же
/// `backup::verify`, что и при ручном восстановлении. Битые копии не
/// предлагаются никогда: восстановить битую — значит потерять и её.
///
/// Ответ — словами и с путём отложенной базы: человеку нужно знать, куда
/// смотреть, если восстановленное окажется не тем, что он ждал.
#[tauri::command]
pub async fn repair_memory(state: State<'_, AppState>) -> Result<String, String> {
    require_automatic_memory_repair(state.inner.memory_repair_allowed)?;
    let base = state.inner.base_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let best = crate::backup::best_usable(&crate::backup::dir(&base)).ok_or_else(|| {
            "годной копии нет: восстанавливать не из чего, и делать вид, что получилось, \
             было бы хуже"
                .to_string()
        })?;
        let restored = crate::backup::restore(&base, &best.file)?;
        Ok(match restored.previous {
            Some(previous) => format!(
                "память восстановлена из копии {} ({}); прежняя база отложена: {previous}. \
                 Перезапустите приложение, чтобы она открылась",
                restored.file,
                crate::backup::human_bytes(restored.bytes)
            ),
            None => format!(
                "память восстановлена из копии {} ({}); прежней базы не было. \
                 Перезапустите приложение, чтобы она открылась",
                restored.file,
                crate::backup::human_bytes(restored.bytes)
            ),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// D-101: неподтверждённая схема не является повреждением и не заменяется автоматически.
fn require_automatic_memory_repair(allowed: bool) -> Result<(), String> {
    if allowed {
        Ok(())
    } else {
        Err("автоматическое восстановление недоступно: схема не подтверждена или база не требует ремонта; сохраните данные и откройте совместимую версию".to_string())
    }
}

/// Что сеть на самом деле отвечает про каждый адрес каталога.
///
/// Проверка стоит несколько байт: `curl --head`, без тела и без записи файла.
/// Нужна на экране «Модели» — чтобы человек видел «адреса живые» фактом, а не
/// обещанием, и чтобы переехавший релиз обнаруживался до кнопки «Скачать», а
/// не после трёх минут ожидания.
#[tauri::command]
pub async fn probe_network() -> Result<Vec<readiness::AddressProbe>, String> {
    // `curl` — процесс: в асинхронной команде он не должен держать рантайм.
    tauri::async_runtime::spawn_blocking(readiness::probe_all)
        .await
        .map_err(|error| error.to_string())
}

/// Готовность к первому разговору: движок, модель, локальное распознавание, место.
/// Только чтение — ничего не скачивает и не запускает.
#[tauri::command]
pub async fn readiness_status(
    state: State<'_, AppState>,
) -> Result<readiness::ReadinessStatus, String> {
    // Обход папки моделей, `metadata` и проверка движков — диск. На потоке
    // окна это заморозило бы первый экран ровно тогда, когда он нужен
    // (шаги 388/397). `Inner` за `Arc`, поэтому побочному потоку нужен только
    // он и имя журнала, а не всё состояние.
    let inner = state.inner.clone();
    let log_file = state.log_file.clone();
    tauri::async_runtime::spawn_blocking(move || {
        readiness_status_now(&AppState { inner, log_file })
    })
    .await
    .map_err(|error| format!("готовность не посчиталась: {error}"))?
}

/// Готовность без потока окна: её зовёт `spawn_blocking`, а не человек.
fn readiness_status_now(state: &AppState) -> Result<readiness::ReadinessStatus, String> {
    let inner = &state.inner;
    let engine = read_engine_status(state);
    let speech = read_speech_status(state);

    let files = match std::fs::metadata(&inner.models_dir) {
        Ok(_) => models::scan(&inner.models_dir)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => {
            return Err(format!(
                "папку моделей прочитать не удалось: {e}; проверьте права и путь в «Моделях»"
            ))
        }
    };
    let first_ok = files.iter().find(|file| file.ok);
    let model_present = first_ok.is_some();
    let model_name = first_ok.map(|file| file.name.clone());
    let model_bytes = first_ok.map(|file| file.size_bytes).unwrap_or(0);

    let mut status = readiness::build(readiness::Facts {
        engine_found: engine.found,
        engine_running: engine.running,
        engine_program: engine.program,
        engine_search_dir: engine.search_dir,
        model_present,
        model_name,
        model_bytes,
        models_dir: inner.models_dir.display().to_string(),
        free_bytes: models::free_space(&inner.models_dir),
        speech_found: speech.found,
        speech_model: speech.model,
        speech_search_dir: speech.search_dir,
        speech_runtime_managed: crate::runtime::is_managed(
            &inner.base_dir,
            crate::runtime::Kind::Whisper,
        ),
    });
    status.download_name = download::active_name();
    status.runtime_managed =
        crate::runtime::is_managed(&inner.base_dir, crate::runtime::Kind::Llama);
    Ok(status)
}

/// Какой движок доставляем по кнопке. Строка, а не enum: через IPC приходят строки,
/// и незнакомое имя должно честно отклоняться, а не молча трактоваться как llama.
fn runtime_kind(name: &str) -> Result<crate::runtime::Kind, String> {
    match name {
        "llama" => Ok(crate::runtime::Kind::Llama),
        "whisper" => Ok(crate::runtime::Kind::Whisper),
        other => Err(format!(
            "неизвестный движок «{other}»: доступны llama и whisper"
        )),
    }
}

/// Download only the compiled-in pinned runtime. No execution after install.
/// The kind is named by the caller; the source, hash and destination are not.
#[tauri::command]
pub async fn download_runtime(
    state: State<'_, AppState>,
    kind: String,
) -> Result<crate::runtime::Installed, String> {
    let kind = runtime_kind(&kind)?;
    let base = state.inner.base_dir.clone();
    tauri::async_runtime::spawn_blocking(move || crate::runtime::install(&base, kind))
        .await
        .map_err(|e| e.to_string())?
}

/// Only the app-owned versioned directory may be removed. Never manual files.
#[tauri::command]
pub async fn remove_runtime(state: State<'_, AppState>, kind: String) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let kind = runtime_kind(&kind)?;
    ENGINE_STARTING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "движок запускается; дождитесь завершения".to_string())?;
    let _guard = EngineStartGuard;
    if state
        .inner
        .engine
        .lock()
        .map_err(|e| e.to_string())?
        .is_some()
    {
        return Err("сначала остановите движок в «Моделях»".into());
    }
    // Whisper запускается на каждый запрос распознавания: пока запрос идёт,
    // файлы заняты и удалять их рано — честнее попросить подождать.
    if matches!(kind, crate::runtime::Kind::Whisper) && state.inner.asr.busy() {
        return Err("локальное распознавание ещё работает; дождитесь конца и повторите".into());
    }
    let base = state.inner.base_dir.clone();
    tauri::async_runtime::spawn_blocking(move || crate::runtime::remove(&base, kind))
        .await
        .map_err(|e| e.to_string())?
}

/// Итог «удалить всё скачанное»: что удалено, что не удалось и сколько освободилось.
///
/// Почему не `Result<(), String>`. Удаление пяти вещей — это пять разных исходов:
/// движок может работать (его трогать нельзя), распознавание может быть занято,
/// файл модели может быть открыт. Одна строка ошибки заставила бы человека
/// догадываться, что именно осталось на диске.
#[derive(Debug, Serialize)]
pub struct RemovedAll {
    /// Сколько байт освободилось на самом деле.
    pub freed_bytes: u64,
    /// Что удалено — именами, а не «модели».
    pub removed: Vec<String>,
    /// Что осталось и почему. Пусто — удалилось всё.
    pub kept: Vec<String>,
}

/// Удалить всё скачанное: модели и движки — одной командой.
///
/// Человек владеет своими гигабайтами, и «удалить» должно быть одним действием, а
/// не пятью: у кого-то это 1.2 ГБ на диске, и убирать их по файлу — издевательство.
///
/// Три правила:
///
///  * **сначала считаем, потом удаляем.** Иначе «0 байт» читалось бы как «ничего
///    не было», даже когда освободилось полтора гигабайта;
///  * **работающий движок не трогаем.** Удалить запущенный exe нельзя, а главное
///    — незачем: человек сам решит, когда остановить;
///  * **чужое не удаляем.** `runtime::remove` проверяет метку владения, и если
///    каталог положен человеком, он останется — с причиной, а не молча.
#[tauri::command]
pub async fn remove_everything(state: State<'_, AppState>) -> Result<RemovedAll, String> {
    use std::sync::atomic::Ordering;

    // Движок запущен — это не повод отказывать целиком: удаляем то, что можно.
    let engine_running = state
        .inner
        .engine
        .lock()
        .map_err(|e| e.to_string())?
        .is_some();

    // Клонируем `Arc<Inner>`, а не пути: память в нём уже открыта. Второе
    // соединение к той же базе ради `forget()` ждало бы блокировку, которую
    // держит первое, — и удаление файла зависело бы от порядка операций.
    let inner = state.inner.clone();
    let asr_busy = inner.asr.busy();

    if ENGINE_STARTING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("движок запускается; дождитесь завершения".into());
    }
    let _guard = EngineStartGuard;

    tauri::async_runtime::spawn_blocking(move || {
        let mut removed = Vec::new();
        let mut kept = Vec::new();
        let mut freed = 0u64;

        let base = inner.base_dir.clone();
        let models_dir = inner.models_dir.clone();

        // Модели: обычные файлы в папке моделей, чужого там нет.
        let files = crate::models::scan(&models_dir).unwrap_or_default();
        for file in files {
            match crate::models::remove(&models_dir, &file.name, &inner.memory) {
                Ok(()) => {
                    freed += file.size_bytes;
                    removed.push(file.name);
                }
                Err(error) => kept.push(format!("{}: {error}", file.name)),
            }
        }

        // Движки: каталоги под управлением приложения.
        for kind in [crate::runtime::Kind::Llama, crate::runtime::Kind::Whisper] {
            let name = match kind {
                crate::runtime::Kind::Llama => "движок llama.cpp",
                crate::runtime::Kind::Whisper => "движок распознавания",
            };
            let running_this = match kind {
                crate::runtime::Kind::Llama => engine_running,
                crate::runtime::Kind::Whisper => asr_busy,
            };
            if running_this {
                kept.push(format!("{name}: сейчас работает"));
                continue;
            }
            let bytes = crate::runtime::dir_size(&base, kind).unwrap_or(0);
            match crate::runtime::remove(&base, kind) {
                Ok(()) => {
                    freed += bytes;
                    removed.push(name.to_string());
                }
                Err(error) => kept.push(format!("{name}: {error}")),
            }
        }

        Ok(RemovedAll {
            freed_bytes: freed,
            removed,
            kept,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Итог проверки разговора: движок запущен (или уже был запущен) и ответил на
/// безопасный вопрос. `ok` — это «модель ответила непустым текстом», а не «всё хорошо».
#[derive(Debug, Serialize)]
pub struct SmokeResult {
    pub ok: bool,
    /// Что ответила модель, если ответила.
    pub answer: Option<String>,
    /// С какой моделью проверяли.
    pub model: Option<String>,
    pub port: Option<u16>,
    /// Честная приписка: что именно проверено и что нет.
    pub note: String,
}

/// Проверяет разговор: запускает движок с первой целой моделью (если он ещё не запущен)
/// и задаёт один безопасный вопрос.
///
/// Ничего не скачивает. Запуск — явная кнопка или фраза, которой нужна модель, когда
/// оба файла уже лежат на диске. Нет модели — отказ, без установки.
#[tauri::command]
pub async fn smoke_check(state: State<'_, AppState>) -> Result<SmokeResult, String> {
    smoke_check_in(&state).await
}

/// То же, но от `&AppState`: после сна команду зовут изнутри, где `State`
/// взять неоткуда, а второй способ проверки разговора завёл бы второй ответ на
/// вопрос «движок работает?».
pub async fn smoke_check_in(state: &AppState) -> Result<SmokeResult, String> {
    // Clear an exited process, without starting anything.
    let _ = read_engine_status(state);
    let running_port = match state.inner.engine.lock() {
        Ok(guard) => guard.as_ref().map(|server| server.port()),
        Err(_) => return Err("движок не под контролем приложения: перезапустите его".to_string()),
    };

    let (port, model_name) = if let Some(port) = running_port {
        (port, None) // Имя уже загруженной модели здесь не известно: не угадываем.
    } else {
        let name = models::scan(&state.inner.models_dir)?
            .into_iter()
            .find(|file| file.ok)
            .map(|file| file.name)
            .ok_or_else(|| "нет модели с читаемым заголовком: на карточке готовности нажмите «Скачать недостающее и открыть разговор»".to_string())?;
        let status = start_engine_in(state, name.clone()).await?;
        let port = status.port.ok_or_else(|| "движок не запущен".to_string())?;
        (port, Some(name))
    };

    let body = llm::chat_body("Ответь одним словом: готово", "local");
    let answered = tauri::async_runtime::spawn_blocking(move || {
        llm::ask(port, &body, std::time::Duration::from_secs(30))
    })
    .await
    .map_err(|error| format!("проверка не выполнилась: {error}"))?;

    match answered {
        Ok(answer) if !answer.trim().is_empty() => Ok(SmokeResult {
            ok: true,
            answer: Some(answer),
            model: model_name,
            port: Some(port),
            note: "движок запущен и ответил на тестовый вопрос. Это проверяет только разговор, а не выполнение действий".to_string(),
        }),
        Ok(_) => Ok(SmokeResult {
            ok: false,
            answer: None,
            model: model_name,
            port: Some(port),
            note: "движок ответил пустым текстом: разговор не подтверждён".to_string(),
        }),
        Err(error) => Ok(SmokeResult {
            ok: false,
            answer: None,
            model: model_name,
            port: Some(port),
            note: format!("движок не ответил: {error}"),
        }),
    }
}

/// Удаляет файл модели.
///
/// Необратимо, поэтому подтверждение спрашивает интерфейс, а команда только делает
/// то, о чём уже договорились. Хеш из памяти убирается вместе с файлом.
#[tauri::command]
pub fn remove_model(state: State<'_, AppState>, name: String) -> Result<(), String> {
    models::remove(&state.inner.models_dir, &name, &state.inner.memory)
}

/// Что известно о движке моделей.
#[derive(Debug, Serialize)]
pub struct EngineStatus {
    /// Найден ли `llama-server.exe` рядом с приложением или в `PATH`.
    pub found: bool,
    /// Полный путь к движку, если он найден.
    pub program: Option<String>,
    /// Где приложение его ищет — это нужно, чтобы человек знал, куда положить файл.
    pub search_dir: String,
    pub running: bool,
    pub port: Option<u16>,
    pub pid: Option<u32>,
}

fn read_engine_status(state: &AppState) -> EngineStatus {
    let program = llama::find_program(&state.inner.base_dir);

    let (running, port, pid) = match state.inner.engine.lock() {
        Ok(mut guard) => {
            if guard.as_mut().is_some_and(|server| !server.is_alive()) {
                *guard = None;
            }
            match guard.as_ref() {
                Some(server) => (true, Some(server.port()), Some(server.pid())),
                None => (false, None, None),
            }
        }
        // Отравленный мьютекс: считаем, что движок не под нашим контролем.
        Err(_) => (false, None, None),
    };

    EngineStatus {
        found: program.is_some(),
        program: program.map(|path| path.display().to_string()),
        search_dir: state.inner.base_dir.join("sidecars").display().to_string(),
        running,
        port,
        pid,
    }
}

/// Отпустить движок, если он простоял дольше положенного.
///
/// Возвращает причину, если отпустил: её пишем в журнал, чтобы «куда делся движок»
/// имело ответ, а не выглядело пропажей. Ошибка самого `stop` не возвращается —
/// движок всё равно уже отвязан от состояния, и повторять остановку бессмысленно.
fn release_if_idle(state: &AppState) -> Option<String> {
    let idle_for = {
        let idle = match state.inner.engine_idle.lock() {
            Ok(idle) => idle,
            Err(poisoned) => poisoned.into_inner(),
        };
        if !idle.expired() {
            return None;
        }
        idle.idle_for()
    };

    let taken = state
        .inner
        .engine
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    let mut server = taken?;

    // Счётчик остановок: запуск, начатый до этого момента, не должен «воскреснуть»
    // после выгрузки — то же правило, что у кнопки «Остановить».
    ENGINE_STOP_EPOCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Err(error) = server.stop() {
        tracing::warn!(%error, "движок не остановился при выгрузке по простою");
    }

    Some(format!(
        "движок выгружен: простоем {} мин",
        idle_for.as_secs() / 60
    ))
}

/// Отметить обращение к движку: он нужен сейчас и ещё немного поживёт.
fn touch_engine(state: &AppState) {
    let mut idle = match state.inner.engine_idle.lock() {
        Ok(idle) => idle,
        Err(poisoned) => poisoned.into_inner(),
    };
    idle.touch();
}

/// Состояние движка. Ничего не запускает — просто отвечает, что есть.
///
/// Заодно выгружает движок, если он простоял дольше порога: это единственное
/// место, куда интерфейс заглядывает регулярно, и будить приложение ради таймера
/// незачем. Найденный при таком обходе движок отпускается — и об этом сказано.
#[tauri::command]
pub fn engine_status(state: State<'_, AppState>) -> EngineStatus {
    if let Some(reason) = release_if_idle(&state) {
        tracing::info!(%reason);
    }
    read_engine_status(&state)
}

static ENGINE_STARTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ENGINE_STOP_EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
struct EngineStartGuard;
impl Drop for EngineStartGuard {
    fn drop(&mut self) {
        ENGINE_STARTING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Запускает `llama-server` с файлом модели `name`.
///
/// Ошибки разные и говорят разное: «движка нет» (положите файл), «модели нет»
/// (скачайте) и «не ответил за 60 с» (смотрите лог). Смешивать их в одно «не удалось»
/// значит отнять у человека единственную подсказку.
/// Что случилось с движком после сна и что с ним сделали.
///
/// Шаг 142. Возвращается числом и словами: экран показывает факт, а не
/// догадку, а журнал — что именно произошло.
#[derive(serde::Serialize, Clone, Debug)]
pub struct WakeReport {
    /// Действие: `nothing`, `restart`, `leave`, `restart-stuck`.
    pub action: String,
    /// Словами: что случилось.
    pub note: String,
    /// Движок запущен после разбора.
    pub running: bool,
}

/// Разобраться с движком после пробуждения.
///
/// Почему это здесь, а не в подписке на событие. Само событие приходит из
/// `lib.rs`, а разбираться нужно с тем же `AppState`, что и у команд; делать
/// это отдельным путём значит завести второй способ управлять движком — и
/// однажды получить два ответа на один вопрос «он запущен?».
///
/// Фраза человека при этом не теряется не потому, что мы её спасаем: она живёт
/// в поле экрана и в черновике (шаг 26), а не в движке. Здесь важно другое —
/// не начать разговор с мёртвым движком, сделав вид, что всё в порядке.
#[tauri::command]
pub async fn after_wake(state: State<'_, AppState>) -> Result<WakeReport, String> {
    // Что было до сна: движок под нашим управлением или нет.
    let before = if state
        .inner
        .engine
        .lock()
        .map(|guard| guard.is_some())
        .unwrap_or(false)
    {
        crate::wake::Before::Running
    } else {
        crate::wake::Before::Stopped
    };

    // Живость и здоровье — два факта, снятые по отдельности. Проверка здоровья
    // ходит по сети, и держать на это время замок движка нельзя: любая команда,
    // спросившая статус, ждала бы секунды. Поэтому из замка выходим и проверяем
    // по снятой копии.
    let snapshot = match state.inner.engine.lock() {
        // Не в guard'е: `alive()` чистит зомби и потому берёт `&mut`, а pattern
        // guard держит заимствование неизменяемым — компилятор справедливо
        // отказывает. Плюс в guard'е побочное действие выглядело бы как
        // «просто проверка условия», хотя оно убирает процесс.
        Ok(mut guard) => match guard.as_mut() {
            Some(server) => {
                if server.alive() {
                    Some((server.port(), server.health_path().to_string()))
                } else {
                    None
                }
            }
            None => None,
        },
        Err(_) => None,
    };

    let after = match snapshot {
        None => crate::wake::After::Dead,
        // Тот же путь, по которому движок проверяется при запуске: «отвечает» и
        // «есть» не должны проверяться разными способами.
        Some((port, path)) => {
            let budget = std::time::Duration::from_millis(crate::idle::WAKE_BUDGET_MS);
            if crate::server::answers_at(port, &path, budget) {
                crate::wake::After::Alive
            } else {
                crate::wake::After::Silent
            }
        }
    };

    let action = crate::wake::after_wake(before, after);
    let mut note = crate::wake::explain(action).to_string();

    match action {
        // Отвечает — не трогаем. Не было — не запускаем: после сна человек мог
        // закрыть движок намеренно, и поднимать его без просьбы значило бы
        // тратить гигабайты памяти на работу, которую не просили.
        crate::wake::WakeAction::Nothing | crate::wake::WakeAction::Leave => {}
        crate::wake::WakeAction::Restart | crate::wake::WakeAction::RestartStuck => {
            // Зависший сначала убираем: иначе порт занят и новый движок не встанет.
            if action == crate::wake::WakeAction::RestartStuck {
                if let Ok(mut guard) = state.inner.engine.lock() {
                    if let Some(mut server) = guard.take() {
                        let _ = server.stop();
                    }
                }
            }
            // Поднимаем тем же путём, что и обычная проверка разговора: он уже
            // умеет выбрать модель, запустить движок и убедиться, что тот
            // ответил. Второй способ запуска значил бы второй ответ на вопрос
            // «движок запущен?», и однажды они разошлись бы.
            match smoke_check_in(&state).await {
                Ok(result) if result.ok => note.push_str("; разговор проверен"),
                Ok(result) => {
                    note.push_str(&format!("; но разговор не подтвердился: {}", result.note))
                }
                Err(error) => note.push_str(&format!("; поднять не удалось: {error}")),
            }
        }
    }

    let running = state
        .inner
        .engine
        .lock()
        .map(|guard| guard.is_some())
        .unwrap_or(false);

    Ok(WakeReport {
        action: match action {
            crate::wake::WakeAction::Nothing => "nothing",
            crate::wake::WakeAction::Restart => "restart",
            crate::wake::WakeAction::Leave => "leave",
            crate::wake::WakeAction::RestartStuck => "restart-stuck",
        }
        .to_string(),
        note,
        running,
    })
}

#[tauri::command]
pub async fn start_engine(
    state: State<'_, AppState>,
    name: String,
) -> Result<EngineStatus, String> {
    start_engine_in(&state, name).await
}

/// Запуск движка без `State`: нужен тому, кто уже держит `&AppState`.
pub async fn start_engine_in(state: &AppState, name: String) -> Result<EngineStatus, String> {
    use std::sync::atomic::Ordering;
    let stop_epoch = ENGINE_STOP_EPOCH.load(Ordering::SeqCst);
    ENGINE_STARTING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "движок уже запускается".to_string())?;
    let _start_guard = EngineStartGuard;
    let _ = read_engine_status(state);
    if state
        .inner
        .engine
        .lock()
        .map(|guard| guard.is_some())
        .unwrap_or(false)
    {
        return Err("движок уже запущен — сначала остановите его".to_string());
    }

    let inner = state.inner.clone();
    if !crate::runtime::safe_relative(&name)
        || name.contains(['/', '\\'])
        || !name.to_ascii_lowercase().ends_with(".gguf")
    {
        return Err("нужно имя файла .gguf из папки моделей, а не путь".into());
    }
    let model = inner.models_dir.join(&name);
    if !model.is_file() {
        return Err(format!("файла модели нет: {name}"));
    }

    let program = llama::find_program(&inner.base_dir).ok_or_else(|| {
        format!(
            "движок не найден: положите llama-server.exe в {}",
            inner.base_dir.join("sidecars").display()
        )
    })?;

    // Хеш модели — до запуска, а не после падения движка. Заголовок GGUF
    // читается с начала файла и пропустит файл, обрезанный посередине; хеш
    // его поймает. Сверяем с тем, что помним о файле: запись из скачивания
    // или из каталога. Хеша нет — так и говорим в отчёте, а не делаем вид,
    // что проверили.
    let expected = inner
        .memory
        .fact(&crate::models::hash_key(&name))
        .or_else(|| {
            let catalog = crate::readiness::catalog();
            if catalog.model.file == name {
                Some(catalog.model.sha256.clone())
            } else {
                None
            }
        });
    let checked = tauri::async_runtime::spawn_blocking({
        let model = model.clone();
        let expected = expected.clone();
        move || crate::models::check_hash(&model, expected.as_deref())
    })
    .await
    .map_err(|error| format!("проверка модели не выполнилась: {error}"))??;
    if checked.is_none() {
        tracing::warn!(%name, "хеш модели неизвестен: запускаю без сверки");
    }

    let port = server::free_port()?;
    let log = inner.base_dir.join(format!("llama-server-{port}.log"));
    let spec = llama::spec(&program, &model, port);
    let run = inner.memory.start_run("server", &name).ok();

    let managed_base = state.inner.base_dir.clone();
    let managed = program.starts_with(crate::runtime::directory(
        &managed_base,
        crate::runtime::Kind::Llama,
    ));
    let started = tauri::async_runtime::spawn_blocking(move || {
        if managed {
            crate::runtime::verify(&managed_base, crate::runtime::Kind::Llama)?;
        }
        Server::start(&spec, &log, std::time::Duration::from_secs(60))
    })
    .await
    .map_err(|error| format!("запуск не выполнился: {error}"))?;

    let result = match started {
        Ok(mut server) => match state.inner.engine.lock() {
            Ok(mut guard) if ENGINE_STOP_EPOCH.load(Ordering::SeqCst) == stop_epoch => {
                *guard = Some(server);
                // Новый движок не «простоял» ни секунды: без этой отметки первый же
                // опрос статуса мог бы выгрузить только что поднятый движок — таймер
                // простоя тикал всё время, пока его запускали.
                touch_engine(state);
                Ok(())
            }
            _ => {
                let _ = server.stop();
                Err("запуск отменён или состояние движка недоступно".to_string())
            }
        },
        Err(error) => Err(error),
    };

    if let Some(run) = run {
        let outcome = if result.is_ok() { "ok" } else { "failed" };
        let _ = state.inner.memory.finish_run(run, outcome);
    }

    result.map(|()| read_engine_status(state))
}

/// Останавливает движок. Не запущен — не ошибка: цель достигнута.
#[tauri::command]
pub fn stop_engine(state: State<'_, AppState>) -> EngineStatus {
    ENGINE_STOP_EPOCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let taken = state
        .inner
        .engine
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());

    if let Some(mut server) = taken {
        if let Err(error) = server.stop() {
            tracing::warn!(%error, "движок не остановился штатно");
        }
    }

    read_engine_status(&state)
}

/// Роль модели в интерфейсе: требование роли плюс то, что на неё назначено.
#[derive(Debug, Serialize)]
pub struct RoleView {
    pub id: String,
    pub title: String,
    pub purpose: String,
    pub max_bytes: u64,
    /// Назначенный файл (только имя, без пути).
    pub assigned: Option<String>,
    /// Размер назначенного файла, если его удалось узнать.
    pub assigned_bytes: Option<u64>,
    /// Влезает ли назначенный файл в потолок роли.
    pub fits: bool,
}

fn role_views(state: &AppState) -> Vec<RoleView> {
    let dir = &state.inner.models_dir;
    let files = models::scan(dir).unwrap_or_default();

    roles::all()
        .iter()
        .map(|role| {
            let assigned = roles::assigned(&state.inner.memory, &role.id);
            let size = assigned.as_ref().and_then(|name| {
                files
                    .iter()
                    .find(|file| &file.name == name)
                    .map(|file| file.size_bytes)
            });

            RoleView {
                id: role.id.clone(),
                title: role.title.clone(),
                purpose: role.purpose.clone(),
                max_bytes: role.max_bytes,
                fits: size.is_none_or(|bytes| roles::fits(role, bytes)),
                assigned,
                assigned_bytes: size,
            }
        })
        .collect()
}

/// Роли моделей: что от них требуется и какая модель на роль назначена.
#[tauri::command]
pub fn list_roles(state: State<'_, AppState>) -> Vec<RoleView> {
    role_views(&state)
}

/// Назначить файл на роль. Файл обязан существовать: роль, которая указывает в пустоту,
/// выглядит настроенной, но ею не является.
#[tauri::command]
pub fn assign_role(
    state: State<'_, AppState>,
    role: String,
    name: String,
) -> Result<Vec<RoleView>, String> {
    roles::assign(&state.inner.models_dir, &state.inner.memory, &role, &name)?;
    Ok(role_views(&state))
}

/// Снять назначение с роли.
#[tauri::command]
pub fn clear_role(state: State<'_, AppState>, role: String) -> Result<Vec<RoleView>, String> {
    roles::clear(&state.inner.memory, &role)?;
    Ok(role_views(&state))
}

/// Результат проверки плана: сам план (если разобрался) и список проблем.
#[derive(Debug, Serialize)]
pub struct PlanCheck {
    pub plan: Option<Plan>,
    /// Пусто — план исполним. Каждая проблема называет шаг и причину.
    pub problems: Vec<Problem>,
    /// Что можно сразу, а что человек должен разрешить. Считается без разрешений:
    /// интерфейс показывает галочки именно там, где они нужны.
    pub gates: Vec<StepGate>,
    /// Чего не хватает шагам. Спросить это — дело интерфейса; ответ вернётся в
    /// `fill_plan`, а не в свободный текст.
    pub questions: Vec<Question>,
}

/// Проверяет план из JSON. Ничего не исполняет: это ровно то, что должно случиться
/// до первого шага — иначе план из модели исполнялся бы «на доверии».
#[tauri::command]
pub fn check_plan(state: State<'_, AppState>, json: String) -> PlanCheck {
    match plan::parse(&json) {
        Err(error) => PlanCheck {
            plan: None,
            problems: vec![Problem {
                position: 0,
                registry: String::new(),
                problem: error,
            }],
            gates: Vec::new(),
            questions: Vec::new(),
        },
        Ok(parsed) => PlanCheck {
            problems: plan::check(&parsed, &state.inner.registry),
            gates: plan::gate_plan(&parsed, &state.inner.registry, &[]),
            questions: plan::questions(&parsed, &state.inner.registry),
            plan: Some(parsed),
        },
    }
}

/// Сохраняет проверенный план в памяти. Невалидный план не сохраняется: память не
/// должна помнить то, что нельзя исполнить.
#[tauri::command]
pub fn save_plan(state: State<'_, AppState>, json: String) -> Result<PlanCheck, String> {
    let parsed = plan::parse(&json)?;
    let problems = plan::check(&parsed, &state.inner.registry);
    let gates = plan::gate_plan(&parsed, &state.inner.registry, &[]);
    let questions = plan::questions(&parsed, &state.inner.registry);
    if !problems.is_empty() {
        return Ok(PlanCheck {
            plan: Some(parsed),
            problems,
            gates,
            questions,
        });
    }

    plan::remember(&state.inner.memory, &parsed)?;
    Ok(PlanCheck {
        plan: Some(parsed),
        problems: Vec::new(),
        gates,
        questions,
    })
}

/// Черновик плана из сказанного: один шаг, который приложение правда умеет.
///
/// Это запасной путь, а не замена модели: шаг берётся из реестра по совпадению слов, а
/// данные для него — из памяти прошлого удачного запуска. Ничего не выдумывается, и
/// если данных не хватает, `problems` скажет, каких именно.
#[tauri::command]
pub fn draft_plan(state: State<'_, AppState>, query: String) -> Option<PlanCheck> {
    let inner = &state.inner;

    // Сначала находим шаг, потом спрашиваем память по его ключу: параметры хранятся по
    // инструменту, а имя инструмента известно только после поиска.
    let found = plan::draft(&query, &inner.registry, None)?;
    let key = found.steps[0].registry.clone();
    let plan = match inner.memory.last_params(&key) {
        Some(params) => plan::draft(&query, &inner.registry, Some(params))?,
        None => found,
    };

    Some(PlanCheck {
        problems: plan::check(&plan, &inner.registry),
        gates: plan::gate_plan(&plan, &inner.registry, &[]),
        questions: plan::questions(&plan, &inner.registry),
        plan: Some(plan),
    })
}

/// Вписывает ответы человека в план и перепроверяет его.
///
/// Это и есть уточнение: приложение спросило — человек ответил — план стал исполнимым.
/// Ничего не запускается: запуск остаётся отдельным решением.
#[tauri::command]
pub fn fill_plan(
    state: State<'_, AppState>,
    json: String,
    answers: Vec<Answer>,
) -> Result<PlanCheck, String> {
    let mut parsed = plan::parse(&json)?;
    plan::fill(&mut parsed, &answers)?;

    let rechecked = serde_json::to_string(&parsed)
        .map_err(|error| format!("план не переписывается: {error}"))?;

    let _ = plan::remember(&state.inner.memory, &parsed);
    Ok(check_plan(state, rechecked))
}

/// Записать просьбу как задачу на обучение и рассказать, что для неё нужно.
///
/// Вызывается, когда приложение не нашло, чем выполнить сказанное. `None` означает
/// «учиться нечему»: либо это уже умеем, либо в реестре такого нет вовсе.
#[tauri::command]
pub fn request_learning(
    state: State<'_, AppState>,
    query: String,
) -> Result<Option<Learning>, String> {
    let inner = &state.inner;

    // Первая строка, которую человек имел в виду: если у неё уже есть рука — учиться
    // нечему, и молчать об этом честнее, чем записывать в список дел.
    let Some(item) = planner::plan(&inner.registry, &query, 8).into_iter().next() else {
        return Ok(None);
    };
    if item.tool.is_some() {
        return Ok(None);
    }

    let Some(action) = inner.registry.by_key(&item.key) else {
        return Ok(None);
    };

    // Журнал считает время в `u128`, память — в `u64`: просьбе хватает миллисекунд.
    learn::request(&inner.memory, action, &query, now_ms() as u64).map(Some)
}

/// Всё, чему приложение ещё не научилось, — самое просимое сверху.
#[tauri::command]
pub fn learning_requests(state: State<'_, AppState>) -> Vec<Learning> {
    learn::all(&state.inner.memory, &state.inner.registry)
}

/// Последний сохранённый план, если он был.
#[tauri::command]
pub fn last_plan(state: State<'_, AppState>) -> Option<Plan> {
    plan::last(&state.inner.memory)
}

/// Последние запуски из памяти (SQLite), новые сверху. В отличие от журнала это
/// структура: запуск, шаг, итог — то, что нужно планировщику и экрану истории.
#[tauri::command]
pub async fn memory_runs(
    state: State<'_, AppState>,
    limit: usize,
) -> Result<Vec<RunRecord>, String> {
    // Чтение базы — это диск и разбор строк, а экран истории спрашивает часто.
    // На потоке окна это задерживало бы ввод в поиске (шаг 394).
    let inner = state.inner.clone();
    let limit = limit.clamp(1, 200);
    tauri::async_runtime::spawn_blocking(move || {
        inner
            .memory
            .recent_runs(limit)
            .map_err(|error| format!("память запусков не прочиталась: {error}"))
    })
    .await
    .map_err(|error| format!("память запусков не прочиталась: {error}"))?
}

/// Поиск по памяти: «что я делал с этой папкой?». Каждое слово запроса обязано
/// найтись, и ответ говорит, какие слова совпали — иначе поиск по памяти выглядит
/// как гадание.
#[tauri::command]
pub async fn search_episodes(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<Episode>, String> {
    // Поиск идёт по сотням дел и сравнивает слова в каждом: это работа, а не
    // «взять строку». Поиск запускается на каждое нажатие клавиши, и на потоке
    // окна он задерживал бы сам ввод — то есть мешал бы человеку печатать в
    // собственном поиске (шаг 394). Результат, в отличие от прежнего «при
    // ошибке — пусто», больше не выдаёт сбой за «ничего не нашлось».
    let inner = state.inner.clone();
    let limit = limit.unwrap_or(20).clamp(1, 100);
    tauri::async_runtime::spawn_blocking(move || {
        inner
            .memory
            .search(&query, limit)
            .map_err(|error| format!("поиск по памяти не выполнился: {error}"))
    })
    .await
    .map_err(|error| format!("поиск по памяти не выполнился: {error}"))?
}

/// Что известно о локальном распознавании речи.
#[derive(Debug, Serialize)]
pub struct SpeechStatus {
    /// Найден ли `whisper-server.exe` рядом с приложением или в `PATH`.
    pub found: bool,
    pub program: Option<String>,
    /// Файл модели распознавания, если он лежит в папке моделей.
    pub model: Option<String>,
    /// Куда положить движок и модель — чтобы человеку не гадать.
    pub search_dir: String,
    pub models_dir: String,
}

/// Модель распознавания: `ggml-*.bin` в папке моделей. Имя проверяется по смыслу,
/// потому что `.bin` бывает разный, а брать «первый попавшийся» — значит подсунуть
/// движку чужие веса и получить мусор вместо текста.
fn speech_model(inner: &Inner) -> Option<std::path::PathBuf> {
    let entries = std::fs::read_dir(&inner.models_dir).ok()?;
    let mut found: Vec<std::path::PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            path.is_file()
                && name.ends_with(".bin")
                && (name.contains("whisper") || name.starts_with("ggml-"))
        })
        .collect();
    found.sort();
    found.into_iter().next()
}

fn read_speech_status(state: &AppState) -> SpeechStatus {
    let inner = &state.inner;
    let program = stt::find_program(&inner.base_dir);
    let model = speech_model(inner);

    SpeechStatus {
        found: program.is_some(),
        program: program.map(|path| path.display().to_string()),
        model: model.map(|path| path.display().to_string()),
        search_dir: inner.base_dir.join("sidecars").display().to_string(),
        models_dir: inner.models_dir.display().to_string(),
    }
}

/// Факт, который человек уже говорил: «папка для отчётов — D:\\Отчёты».
#[derive(Debug, Serialize)]
pub struct Fact {
    pub key: String,
    pub value: String,
}

/// Что приложение уже знает. Пустая память — пустой список, ошибка чтения — отказ.
#[tauri::command]
pub fn facts(state: State<'_, AppState>) -> Result<Vec<Fact>, String> {
    let facts = state
        .inner
        .memory
        .facts()
        .map_err(|error| error.to_string())?;
    Ok(facts
        .into_iter()
        .map(|(key, value)| Fact { key, value })
        .collect())
}

/// Запомнить сказанное, чтобы не спрашивать второй раз.
#[tauri::command]
pub fn remember_fact(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let key = key.trim();
    let value = value.trim();
    if key.is_empty() || value.is_empty() {
        return Err("нечего запоминать: нужен и вопрос, и ответ".to_string());
    }

    state
        .inner
        .memory
        .remember(key, value)
        .map_err(|error| format!("память не ответила: {error}"))
}

/// Забыть факт: человек имеет право на «я этого больше не говорил».
#[tauri::command]
pub fn forget_fact(state: State<'_, AppState>, key: String) -> Result<(), String> {
    state
        .inner
        .memory
        .forget(key.trim())
        .map_err(|error| format!("память не ответила: {error}"))
}

/// Что сейчас перед человеком. Только чтение: ни клика, ни переключения окон.
#[tauri::command]
pub fn foreground_window() -> Result<window::Foreground, String> {
    window::foreground().map_err(|reason| format!("{reason}. {}", window::note()))
}

/// Нажать элемент активного окна по имени.
///
/// Почему отдельная команда, а не «рука» из реестра: нажатие по имени — это вид действия
/// над чужим окном, и у него другая проверка. Здесь нет токенов и подтверждений политики
/// по той простой причине, что подтверждение тут одно и прямое: `confirmed` приходит из
/// интерфейса, где человек видит имя и вид элемента. Без него не нажимается ничего.
#[tauri::command]
pub async fn ui_press(
    state: State<'_, AppState>,
    name: String,
    confirmed: bool,
) -> Result<uia::Press, String> {
    let target = name.trim().to_string();
    if target.is_empty() {
        return Err("не названо, что нажимать: имя элемента пустое".to_string());
    }
    if !confirmed {
        return Err("нажатие не отправлено: без вашего слова ничего не нажимаю".to_string());
    }

    let inner = Arc::clone(&state.inner);
    let started = now_ms();
    let wanted = target.clone();

    let outcome =
        tauri::async_runtime::spawn_blocking(move || uia::press(uia::MAX_NODES / 3, &wanted))
            .await
            .map_err(|error| format!("нажатие прервано: {error}"))?;

    // Журнал считает время в u128, поле длительности — в u64: миллисекунд хватает обоим.
    let duration = now_ms().saturating_sub(started) as u64;
    // Именно `status`, а не `outcome`: ниже возвращается сам результат нажатия, и затереть
    // его строкой для журнала — ошибка, которую компилятор поймал.
    let (status, note) = match &outcome {
        Ok(press) => ("ok", press.note.clone()),
        Err(reason) => ("failed", reason.clone()),
    };
    let line = format!("{status}: {note}");

    audit(
        &inner,
        Entry {
            kind: AuditKind::Finished,
            subject: &target,
            risk: "ui",
            decision: "confirmed",
            fingerprint: "ui_press",
            // В журнал идёт и «нажато, но ничего не изменилось»: это не успех и не сбой.
            outcome: &line,
            author: None,
            duration_ms: duration,
        },
    );

    outcome
}

/// Ввести текст в поле активного окна, найденное по имени.
///
/// Так же, как нажатие: без `confirmed` не вводится ничего, а результат проверяется
/// чтением обратно. «Введено» — это «поле показывает то же», а не «мы отправили».
#[tauri::command]
pub async fn ui_type(
    state: State<'_, AppState>,
    name: String,
    text: String,
    confirmed: bool,
) -> Result<uia::Typed, String> {
    let target = name.trim().to_string();
    if target.is_empty() {
        return Err("не названо поле: имя элемента пустое".to_string());
    }
    if text.trim().is_empty() {
        return Err("вводить нечего: текст пустой".to_string());
    }
    if !confirmed {
        return Err("ввод не отправлен: без вашего слова ничего не ввожу".to_string());
    }

    let inner = Arc::clone(&state.inner);
    let started = now_ms();
    let field = target.clone();
    let value = text.clone();

    let outcome = tauri::async_runtime::spawn_blocking(move || {
        uia::type_text(uia::MAX_NODES / 3, &field, &value)
    })
    .await
    .map_err(|error| format!("ввод прерван: {error}"))?;

    let duration = now_ms().saturating_sub(started) as u64;
    let (status, note) = match &outcome {
        Ok(typed) => (
            if typed.verified { "ok" } else { "unverified" },
            typed.note.clone(),
        ),
        Err(reason) => ("failed", reason.clone()),
    };
    let line = format!("{status}: {note}");

    // В журнал идёт вид поля и итог, но не сам текст: в поле бывает и личное.
    audit(
        &inner,
        Entry {
            kind: AuditKind::Finished,
            subject: &format!("поле: {target}"),
            risk: "ui",
            decision: "confirmed",
            fingerprint: "ui_type",
            outcome: &line,
            author: None,
            duration_ms: duration,
        },
    );

    outcome
}

/// Сколько сейчас можно делать и почему именно столько.
///
/// Ответ — совет самой себе, а не приказ человеку: загрузку и присутствие видно по
/// измерению, но решает он. Поэтому рядом с числом всегда стоит причина.
#[tauri::command]
pub async fn machine_state(state: State<'_, AppState>) -> Result<machine::State, String> {
    let said = match state.inner.presence.lock() {
        Ok(guard) => *guard,
        Err(_) => None,
    };

    // Замер занимает двести миллисекунд и трогает систему: на потоке интерфейса ему не место.
    let state = tauri::async_runtime::spawn_blocking(move || machine::state_with(said))
        .await
        .map_err(|error| format!("машина не измерилась: {error}"))?;
    Ok(state)
}

/// Сказать машине, уходит человек или работает. Это слово человека, а не догадка.
///
/// Зачем команда, если есть простой ввода. Таймер ошибается в обе стороны: читающего с
/// экрана он считает ушедшим, а ушедшего с ноутбуком — сидящим рядом. Слово сильнее
/// таймера, но не сильнее железа: память и процессор всё равно решают своё.
///
/// `None` — вернуться к измерению («как есть»).
#[tauri::command]
pub async fn declare_presence(
    state: State<'_, AppState>,
    said: Option<String>,
) -> Result<machine::State, String> {
    let declared = match said.as_deref().map(str::trim) {
        None | Some("") => None,
        Some("away") => Some(machine::Presence::Away),
        Some("near") => Some(machine::Presence::Near),
        Some(other) => {
            return Err(format!(
                "непонятное слово про присутствие `{other}`: ожидалось away, near или пусто"
            ))
        }
    };

    match state.inner.presence.lock() {
        Ok(mut guard) => *guard = declared,
        Err(_) => {
            return Err(
                "слово про присутствие не сохранилось: приложение не в порядке, перезапустите"
                    .to_string(),
            )
        }
    }

    let state = tauri::async_runtime::spawn_blocking(move || machine::state_with(declared))
        .await
        .map_err(|error| format!("машина не измерилась: {error}"))?;
    Ok(state)
}

/// Что видно в активном окне — по элементам, а не по пикселям.
///
/// Чтение идёт в отдельном потоке: UIA разговаривает с чужой программой, и если та
/// задумалась, интерфейс не должен замирать вместе с ней. Потолок числа элементов
/// задаёт вызывающий — экран и подсказка модели требуют разного.
#[tauri::command]
pub async fn ui_dump(max: Option<usize>) -> Result<uia::Snapshot, String> {
    let limit = max.unwrap_or(uia::MAX_NODES).clamp(1, uia::MAX_NODES);

    tauri::async_runtime::spawn_blocking(move || uia::dump(limit))
        .await
        .map_err(|error| format!("чтение экрана прервано: {error}"))?
}

/// Что известно о потолках запуска на этой машине.
#[derive(Debug, Serialize)]
pub struct IsolationStatus {
    /// Держит ли система потолки (job object — только Windows).
    pub available: bool,
    /// Потолки пробного запуска словами.
    pub summary: String,
    /// Что именно происходит — и чего не происходит.
    pub note: String,
}

/// Что за клетка у недоверенной команды: AppContainer или (если его нет) хотя бы
/// ограниченный токен.
fn shelter_note(inner: &Inner) -> String {
    if container::available() {
        // Проверяем на месте: система умеет, но профиль может не создаться (так бывает в
        // служебных сессиях), и тогда обещать забор нельзя.
        container::state_note(&inner.base_dir.join("sandbox-probe"))
    } else {
        restricted::note()
    }
}

/// Потолки для запуска: что есть на самом деле, а не что хотелось бы.
#[tauri::command]
pub fn isolation_status(state: State<'_, AppState>) -> IsolationStatus {
    IsolationStatus {
        available: isolation::available(),
        summary: isolation::Limits::trial().describe(),
        note: format!("{}. {}", isolation::note(), shelter_note(&state.inner)),
    }
}

/// Обновить ограниченный статус фонового голоса в трее.
#[tauri::command]
pub fn set_voice_tray_status(app: AppHandle, status: String) -> Result<(), String> {
    crate::tray::set_voice_status(&app, &status)
}

/// Есть ли чем распознавать локально. Ничего не запускает.
#[tauri::command]
pub fn speech_status(state: State<'_, AppState>) -> SpeechStatus {
    read_speech_status(&state)
}

/// Распознаёт запись своим движком, не выпуская звук из компьютера.
///
/// Движок поднимается на один запрос и сразу останавливается: распознавание идёт
/// редко и короткими кусками, а висящий процесс — это утечка, о которой человек не
/// знает. Ошибки разные: нет движка, нет модели, не открыл порт, не разобрал.
#[tauri::command]
pub fn begin_transcription(state: State<'_, AppState>) -> Result<String, String> {
    state.inner.asr.reserve()
}

#[tauri::command]
pub async fn cancel_transcription(
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    let requests = state.inner.asr.clone();
    tauri::async_runtime::spawn_blocking(move || requests.cancel(&request_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn transcribe_local(
    state: State<'_, AppState>,
    audio: Vec<u8>,
    request_id: String,
) -> Result<String, String> {
    let inner = state.inner.clone();
    let lease = inner.asr.acquire(&request_id)?;
    crate::stt_audio::validate(&audio)?;
    let status = read_speech_status(&state);

    let program = stt::find_program(&inner.base_dir).ok_or_else(|| {
        format!(
            "локально распознавать нечем: положите whisper-server.exe в {} или установите его кнопкой на карточке готовности",
            status.search_dir
        )
    })?;
    let model = speech_model(&inner).ok_or_else(|| {
        format!(
            "нет модели распознавания: положите ggml-*.bin в {} или скачайте рекомендованную кнопкой на карточке готовности",
            status.models_dir
        )
    })?;
    // Управляемая установка сверяется по хешам до запуска — как и движок разговора:
    // изменить файлы между установкой и запуском нельзя незаметно.
    let managed_base = inner.base_dir.clone();
    let managed = program.starts_with(crate::runtime::directory(
        &managed_base,
        crate::runtime::Kind::Whisper,
    ));

    let run = inner
        .memory
        .start_run("speech", "локальное распознавание")
        .ok();
    // Копия для записи итога: замыкание забирает свою.
    let memory_owner = inner.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        lease.ticket.check()?;
        if managed {
            crate::runtime::verify(&managed_base, crate::runtime::Kind::Whisper)?;
        }
        let port = server::free_port()?;
        let log = inner.base_dir.join(format!("whisper-server-{port}.log"));
        stt::start_owned(
            &program,
            &model,
            port,
            &log,
            std::time::Duration::from_secs(60),
            &lease.ticket,
        )?;
        let text = stt::post_cancellable(port, &audio, stt::TIMEOUT, &lease.ticket);
        // Check cancellation before delivering a result. Lease Drop kills/reaps on
        // every exit, including readiness/transport errors and unwinding.
        lease.ticket.check()?;
        lease.ticket.stop()?;
        drop(lease);
        text
    })
    .await
    .map_err(|error| format!("распознавание не выполнилось: {error}"))?;

    if let Some(run) = run {
        let outcome = if result.is_ok() { "ok" } else { "failed" };
        let _ = memory_owner.memory.finish_run(run, outcome);
    }

    result
}

/// Профили приложений: что описано и что из этого уже исполняется.
#[tauri::command]
pub fn list_profiles(state: State<'_, AppState>) -> Vec<ProfileView> {
    profiles::all()
        .iter()
        .map(|profile| profile_view(&state.inner, profile))
        .collect()
}

/// Последние события журнала — новые сверху. Экран «Журнал» читает только это:
/// сам файл остаётся источником истины, команда ничего не меняет.
#[tauri::command]
pub fn audit_tail(state: State<'_, AppState>, limit: usize) -> Vec<AuditEvent> {
    state.inner.audit.recent(limit.clamp(1, 500))
}

/// Сценарии: план из шагов. Исполняет каждый шаг интерфейс, через `run_tool` —
/// со своей политикой и своим доказательством.
#[tauri::command]
pub fn list_flows(state: State<'_, AppState>) -> Vec<FlowView> {
    flows::all()
        .iter()
        .map(|flow| flow_view(&state.inner, flow))
        .collect()
}

/// Что политика скажет про действие — без выполнения.
#[tauri::command]
pub fn policy_for(state: State<'_, AppState>, registry: String) -> PolicyView {
    let (decision, risk) = decision_of(&state.inner, &registry);
    PolicyView {
        registry,
        risk,
        decision: decision.as_str().to_string(),
        reason: decision.reason().to_string(),
        needs_token: decision.needs_token(),
    }
}

/// Подтверждение человеком: выдаёт одноразовый токен под конкретные аргументы.
#[tauri::command]
pub fn confirm_tool(
    state: State<'_, AppState>,
    registry: String,
    params: BTreeMap<String, String>,
) -> Result<ConfirmToken, String> {
    let inner = &state.inner;
    let (decision, risk) = decision_of(inner, &registry);

    match decision {
        Decision::Confirm => {
            inner.policy.prune();
            let args: Vec<(String, String)> = params.into_iter().collect();
            let token = inner.policy.issue(&registry, &args);
            let fingerprint = format!("{:016x}", policy::fingerprint(&registry, &args));
            audit(
                inner,
                Entry {
                    kind: AuditKind::Confirmed,
                    subject: &registry,
                    risk: &risk,
                    decision: decision.as_str(),
                    fingerprint: &fingerprint,
                    outcome: "confirmed",
                    author: None,
                    duration_ms: 0,
                },
            );
            Ok(ConfirmToken {
                token,
                ttl_sec: TOKEN_TTL.as_secs(),
            })
        }
        Decision::Deny(_) => Err(decision.reason().to_string()),
        _ => Err("это действие не требует подтверждения".to_string()),
    }
}

/// Запуск инструмента. Для риска выше `read` нужен токен из `confirm_tool`.
#[tauri::command]
pub async fn run_tool(
    state: State<'_, AppState>,
    registry: String,
    params: BTreeMap<String, String>,
    token: Option<u64>,
) -> Result<StepResult, String> {
    let inner = Arc::clone(&state.inner);
    let args: Vec<(String, String)> = params.clone().into_iter().collect();
    let fingerprint = format!("{:016x}", policy::fingerprint(&registry, &args));
    let (decision, risk) = decision_of(&inner, &registry);

    match decision {
        Decision::Deny(reason) => {
            audit(
                &inner,
                Entry {
                    kind: AuditKind::Denied,
                    subject: &registry,
                    risk: &risk,
                    decision: "deny",
                    fingerprint: &fingerprint,
                    outcome: reason,
                    author: None,
                    duration_ms: 0,
                },
            );
            return Ok(StepResult::failed(&registry, reason));
        }
        Decision::Confirm => {
            let token = match token {
                Some(token) => token,
                None => {
                    let reason = "нужно подтверждение человеком";
                    audit(
                        &inner,
                        Entry {
                            kind: AuditKind::Denied,
                            subject: &registry,
                            risk: &risk,
                            decision: "confirm",
                            fingerprint: &fingerprint,
                            outcome: reason,
                            author: None,
                            duration_ms: 0,
                        },
                    );
                    return Ok(StepResult::failed(&registry, reason));
                }
            };
            if let Err(error) = inner.policy.consume(token, &registry, &args) {
                audit(
                    &inner,
                    Entry {
                        kind: AuditKind::Denied,
                        subject: &registry,
                        risk: &risk,
                        decision: "confirm",
                        fingerprint: &fingerprint,
                        outcome: error.as_str(),
                        author: None,
                        duration_ms: 0,
                    },
                );
                return Ok(StepResult::failed(&registry, error.as_str()));
            }
        }
        Decision::Allow | Decision::AllowWithNotice => {}
    }

    if tools::spec(&registry).is_none() {
        return Ok(StepResult::failed(&registry, "такого инструмента ещё нет"));
    }

    inner.cancel.store(false, Ordering::Relaxed);
    audit(
        &inner,
        Entry {
            kind: AuditKind::Requested,
            subject: &registry,
            risk: &risk,
            decision: decision.as_str(),
            fingerprint: &fingerprint,
            outcome: "requested",
            author: None,
            duration_ms: 0,
        },
    );

    // Память пишется до запуска и после него: если приложение упадёт посреди работы,
    // в базе останется запуск со статусом `running` — это видно, а не потеряно.
    // Сессия — чтобы из дела был переход к откату именно его работы (шаг 364).
    let session = undo::current()
        .map(|j| j.session().to_string())
        .unwrap_or_default();
    let run_id = inner.memory.start_run_in("tool", &registry, &session).ok();

    let worker = Arc::clone(&inner);
    let key = registry.clone();
    // Копия нужна, потому что `params` уезжает в фоновый поток: память должна хранить
    // именно те значения, с которыми инструмент действительно работал.
    let remembered = params.clone();
    let outcome =
        tauri::async_runtime::spawn_blocking(move || tools::run(&key, &params, &worker.cancel))
            .await
            .map_err(|error| format!("исполнение прервано: {error}"))?;

    if let Some(run_id) = run_id {
        let summary = if outcome.cancelled {
            "cancelled"
        } else if outcome.ok {
            "ok"
        } else {
            "failed"
        };
        let _ = inner.memory.add_step(
            run_id,
            0,
            &registry,
            outcome.ok,
            &outcome.reason,
            outcome.evidence.kind(),
        );
        let _ = inner.memory.finish_run(run_id, summary);
    }

    // Запоминаем параметры только у удачного запуска: неудачный ввод подставлять нельзя.
    if outcome.ok && !remembered.is_empty() {
        let _ = inner.memory.remember_params(&registry, &remembered);
    }

    let summary = if outcome.ok { "ok" } else { "failed" };
    audit(
        &inner,
        Entry {
            kind: AuditKind::Finished,
            subject: &registry,
            risk: &risk,
            decision: decision.as_str(),
            fingerprint: &fingerprint,
            outcome: summary,
            author: None,
            duration_ms: outcome.duration_ms,
        },
    );

    Ok(outcome)
}

/// Что произошло на одном шаге плана.
#[derive(Debug, Serialize)]
pub struct PlanStepRun {
    pub position: usize,
    pub registry: String,
    /// `ok`, `failed` или `cancelled`.
    pub status: String,
    pub reason: String,
    pub evidence: String,
    pub duration_ms: u64,
}

/// Отчёт о запуске плана. `stopped` пуст только если план прошёл целиком.
#[derive(Debug, Serialize)]
pub struct PlanReport {
    pub goal: String,
    pub steps: Vec<PlanStepRun>,
    pub stopped: Option<String>,
    pub run_id: Option<i64>,
    /// Что видно на экране после работы. Только у планов, которые трогают окно: для
    /// остальных смотреть нечего, и выдумывать «итог» было бы хуже пустоты.
    pub sight: Option<uia::Sight>,
    /// С какого шага продолжать, если план остановился. `None` — продолжать нечего
    /// (план дошёл до конца). Это число, а не текст причины: по тексту нельзя
    /// надёжно продолжить, а по числу можно.
    pub resume_at: Option<usize>,
    /// Шаг, про который при продолжении спросят, а не повторят молча (шаг 144).
    /// `None` — повторять нечего или всё повторяемое безопасно.
    ///
    /// Отдельным полем, а не текстом в `stopped`: экран показывает это **до**
    /// запуска, чтобы человек не упирался в окно посередине, не понимая, почему
    /// его спрашивают про шаг, который он уже подтверждал.
    pub ask_on_resume: Option<usize>,
}

/// Не возвращает автоматическую точку для блокирующего запуска: по цели и
/// результатам шагов нельзя доказать идентичность плана и отсутствие побочных
/// эффектов в момент сбоя. Ошибка требует проверки человеком.
#[tauri::command]
pub async fn plan_checkpoint(
    state: State<'_, AppState>,
    goal: String,
    total: usize,
) -> Result<Option<usize>, String> {
    plan::require_real_memory(state.inner.memory_note.is_some())?;
    state
        .inner
        .memory
        .checkpoint_for(&goal, total)
        .map_err(|error| error.to_string())
}

/// Показать записи, блокирующие эту цель; данные могут не отражать внешние эффекты.
#[tauri::command]
pub async fn plans_needing_review(
    state: State<'_, AppState>,
    goal: String,
) -> Result<Vec<PlanReviewCandidate>, String> {
    let inner = Arc::clone(&state.inner);
    plan::require_real_memory(inner.memory_note.is_some())?;
    tauri::async_runtime::spawn_blocking(move || {
        inner
            .memory
            .plans_needing_review(&goal)
            .map_err(|error| format!("записи не прочитаны: {error}"))
    })
    .await
    .map_err(|error| format!("записи не прочитаны: {error}"))?
}

/// Блокирующие записи по всем целям, страница не является полной историей.
#[tauri::command]
pub async fn all_plans_needing_review(
    state: State<'_, AppState>,
    before: Option<i64>,
) -> Result<PlanReviewPage, String> {
    let inner = Arc::clone(&state.inner);
    plan::require_real_memory(inner.memory_note.is_some())?;
    tauri::async_runtime::spawn_blocking(move || {
        inner
            .memory
            .all_plans_needing_review(before)
            .map_err(|error| format!("записи не прочитаны: {error}"))
    })
    .await
    .map_err(|error| format!("записи не прочитаны: {error}"))?
}

/// Отметка решения не запускает план и не удостоверяет состояние внешних данных.
#[tauri::command]
pub async fn acknowledge_stopped_plan(
    state: State<'_, AppState>,
    run_id: i64,
    snapshot: String,
) -> Result<(), String> {
    let inner = Arc::clone(&state.inner);
    plan::require_real_memory(inner.memory_note.is_some())?;
    tauri::async_runtime::spawn_blocking(move || {
        inner
            .memory
            .acknowledge_stopped_plan(run_id, &snapshot)
            .map_err(|error| format!("решение не подтверждено: {error}"))
    })
    .await
    .map_err(|error| format!("решение не подтверждено: {error}"))?
}

#[tauri::command]
pub async fn run_plan(
    state: State<'_, AppState>,
    json: String,
    approved: Vec<usize>,
    from_step: Option<usize>,
) -> Result<PlanReport, String> {
    let inner = Arc::clone(&state.inner);
    plan::require_real_memory(inner.memory_note.is_some())?;
    let plan = plan::parse(&json)?;

    let resume_at = plan::verified_start(from_step)?;
    if resume_at > plan.steps.len() && !plan.steps.is_empty() {
        return Err(format!(
            "продолжать не с чего: в плане {} шагов, а просят начать с {resume_at}",
            plan.steps.len()
        ));
    }

    let problems = plan::check(&plan, &inner.registry);
    if let Some(problem) = problems.first() {
        return Err(format!("план не запущен: {}", problem.problem));
    }

    let gates = plan::gate_plan(&plan, &inner.registry, &approved);
    if let Some(blocker) = plan::blocker(&gates) {
        return Err(format!("план не запущен: {blocker}"));
    }

    let session = undo::current()
        .map(|j| j.session().to_string())
        .unwrap_or_default();
    // Не выполнять внешние действия, если запись запуска не создана.
    let run_id = inner
        .memory
        .start_plan_checked(&plan.goal, &session)
        .map_err(|error| match error {
            MemoryError::RecoveryUncertain => format!("план не запущен: {error}"),
            other => format!("план не запущен: не удалось записать запуск: {other}"),
        })?;
    // Не перезаписываем последний план, если создание запуска было заблокировано.
    let _ = plan::remember(&inner.memory, &plan);
    inner.cancel.store(false, Ordering::Relaxed);

    // Если план трогает чужое окно, снимаем экран до работы: иначе после работы не с чем
    // сравнить, и «итог» стал бы догадкой.
    let touches_screen = plan.steps.iter().any(|step| {
        matches!(
            step.registry.as_str(),
            "apps-windows|нажать|кнопку" | "apps-windows|ввести|текст"
        )
    });
    let before = if touches_screen {
        uia::dump(uia::MAX_NODES / 3)
            .ok()
            .map(|snapshot| snapshot.elements)
    } else {
        None
    };

    let mut steps = Vec::new();
    let mut stopped: Option<String> = None;

    for (index, step) in plan.steps.iter().enumerate() {
        let position = index + 1;

        // Шаги до точки продолжения уже сделаны прошлым запуском. Пропускаем их,
        // но НЕ молча: в отчёте они видны как `skipped` с причиной, потому что
        // «сделано раньше» и «сделано сейчас» — разные факты, и склеивать их
        // значило бы показывать человеку работу, которой не было.
        if position < resume_at {
            steps.push(PlanStepRun {
                position,
                registry: step.registry.trim().to_string(),
                status: "skipped".to_string(),
                reason: format!("сделано в прошлый раз: продолжаю с шага {resume_at}"),
                evidence: "previous-run".to_string(),
                duration_ms: 0,
            });
            continue;
        }

        let key = step.registry.trim().to_string();

        // «Стоп» между шагами — тоже стоп. Долгий процесс внутри шага бросает сам
        // исполнитель, а шаг без процесса (папка, файл, буфер) иначе начнётся сразу
        // после нажатия: отмена успела бы пройти мимо, и план сделал бы лишнее.
        let cancelled = inner.cancel.load(Ordering::Relaxed);
        if let Some(reason) = plan::stopped_before(position, cancelled) {
            stopped = Some(reason);
            break;
        }

        let args: Vec<(String, String)> = step.params.clone().into_iter().collect();
        let fingerprint = format!("{:016x}", policy::fingerprint(&key, &args));
        let (decision, risk) = decision_of(&inner, &key);

        // Человек разрешил этот шаг в окне плана, поэтому токен выдаётся и сразу
        // тратится здесь: правило «один токен на одно действие» остаётся в силе, а
        // подтверждение остаётся подтверждением, просто данным заранее.
        if decision.needs_token() {
            let token = inner.policy.issue(&key, &args);
            audit(
                &inner,
                Entry {
                    kind: AuditKind::Confirmed,
                    subject: &key,
                    risk: &risk,
                    decision: decision.as_str(),
                    fingerprint: &fingerprint,
                    outcome: "approved in plan",
                    author: None,
                    duration_ms: 0,
                },
            );
            if let Err(error) = inner.policy.consume(token, &key, &args) {
                stopped = Some(format!("шаг {position}: {}", error.as_str()));
                break;
            }
        }

        audit(
            &inner,
            Entry {
                kind: AuditKind::Requested,
                subject: &key,
                risk: &risk,
                decision: decision.as_str(),
                fingerprint: &fingerprint,
                outcome: "requested",
                author: None,
                duration_ms: 0,
            },
        );

        let worker = Arc::clone(&inner);
        let running = key.clone();
        let params = step.params.clone();
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            // Своя рука — только там, где встроенной руки нет: подменять встроенное своим
            // нельзя, иначе однажды не понять, чей код выполнился. Права прежние: строку
            // реестра уже проверили политика, подтверждение и журнал.
            if tools::spec(&running).is_none() {
                let hand = custom::step(&worker.memory, &running, &params, &worker.base_dir);
                if let Some(result) = hand {
                    return result;
                }
            }
            tools::run(&running, &params, &worker.cancel)
        })
        .await
        .map_err(|error| format!("исполнение прервано: {error}"))?;

        let status = if outcome.cancelled {
            "cancelled"
        } else if outcome.ok {
            "ok"
        } else {
            "failed"
        };

        audit(
            &inner,
            Entry {
                kind: AuditKind::Finished,
                subject: &key,
                risk: &risk,
                decision: decision.as_str(),
                fingerprint: &fingerprint,
                outcome: status,
                author: None,
                duration_ms: outcome.duration_ms,
            },
        );

        // Действие уже могло изменить внешний мир. При отказе записи нельзя
        // продолжать другие шаги или заявлять, что текущий не выполнялся.
        inner.memory.add_step(
            run_id,
            position as i64,
            &key,
            outcome.ok && !outcome.cancelled,
            &outcome.reason,
            outcome.evidence.kind(),
        ).map_err(|error| format!(
            "шаг {position} мог изменить данные, но его итог не записан: {error}; проверьте результат перед повтором"
        ))?;

        steps.push(PlanStepRun {
            position,
            registry: key,
            status: status.to_string(),
            reason: outcome.reason.clone(),
            evidence: outcome.evidence.kind().to_string(),
            duration_ms: outcome.duration_ms,
        });

        if outcome.cancelled {
            stopped = Some("отменено человеком".to_string());
            break;
        }
        if !outcome.ok {
            stopped = Some(format!("шаг {position} завершился с ошибкой: {}. Действие могло изменить данные; проверьте результат перед повтором", outcome.reason));
            break;
        }
    }

    let finished = if stopped.is_some() {
        inner.memory.finish_run(run_id, "stopped")
    } else {
        let expected: Vec<&str> = plan
            .steps
            .iter()
            .map(|step| step.registry.as_str())
            .collect();
        inner.memory.finish_plan_checked(run_id, &expected)
    };
    finished.map_err(|error| format!(
        "план мог изменить данные, но итог запуска не подтверждён: {error}; проверьте результат перед повтором"
    ))?;

    // Итог по экрану — не «задача выполнена», а «вот что видно». Приложение не знает,
    // чего хотел человек, и притворяться, что знает, здесь особенно дорого.
    let sight = if touches_screen {
        match uia::dump(uia::MAX_NODES / 3) {
            Ok(snapshot) => Some(uia::sight(
                before.as_deref(),
                &snapshot.title,
                &snapshot.elements,
            )),
            // Окно уже не прочитать (закрылось, потеряло фокус) — говорим это прямо.
            Err(reason) => Some(uia::Sight {
                title: String::new(),
                changed: false,
                comparable: false,
                text: String::new(),
                note: format!("экран после работы не прочитался: {reason}"),
            }),
        }
    } else {
        None
    };

    // Где остановились — числом, а не догадкой по тексту причины. Это то, что
    // вызывающий передаст в `from_step`, когда вернётся к делу.
    let resume_at = stopped.as_ref().map(|_| {
        steps
            .iter()
            .find(|step| step.status != "ok" && step.status != "skipped")
            .map(|step| step.position)
            // Отмена пришла между шагами: неудачного шага нет, продолжать надо
            // со следующего после последнего сделанного.
            .unwrap_or_else(|| {
                steps
                    .iter()
                    .filter(|step| step.status == "ok")
                    .map(|step| step.position)
                    .max()
                    .map(|last| last + 1)
                    .unwrap_or(1)
            })
            .min(plan.steps.len().max(1))
    });

    // Шаг 144: повтор — это второе действие, а не то же самое. Чтение
    // повторяется молча, всё остальное спрашивает: «создать папку» второй раз
    // падает, удаление второй раз может унести лишнее.
    let ask_on_resume = resume_at.and_then(|at| {
        let gates = plan::gate_plan(&plan, &inner.registry, &[]);
        plan::asked_on_resume(&gates, at)
    });

    Ok(PlanReport {
        goal: plan.goal.clone(),
        steps,
        stopped,
        run_id: Some(run_id),
        sight,
        resume_at,
        ask_on_resume,
    })
}

/// Отмена текущего запуска: флаг выставляет исполнитель, процесс убивается в `executor`.
#[tauri::command]
pub fn cancel_tool(state: State<'_, AppState>) {
    state.inner.cancel.store(true, Ordering::Relaxed);
    tracing::info!("запрошена отмена текущего шага");
}

#[cfg(test)]
mod memory_repair_schema_tests {
    use super::require_automatic_memory_repair;

    /// D-101, шаг 191: проверка проходит в ядре до запуска фонового восстановления.
    #[test]
    fn schema_guard_blocks_automatic_repair() {
        assert!(require_automatic_memory_repair(false).is_err());
        assert!(require_automatic_memory_repair(true).is_ok());
    }
}
