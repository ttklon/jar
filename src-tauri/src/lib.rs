//! Ядро ZShelper: каркас приложения, каталог действий и первые «руки».
//!
//! Порядок этапов и контракты — `docs/BUILD-GUIDE.md`. Что уже умеет ядро:
//! * читает реестр и отдаёт его UI (`registry`);
//! * проводит каждое действие через политику риска (`policy`) и журнал (`audit`);
//! * выполняет инструменты (`tools`) с независимой проверкой результата (`verifier`);
//! * собирает их в сценарии (`flows`) — план из шагов, каждый со своим подтверждением;
//! * показывает, что было сделано: журнал (`audit`) читается экраном «История»;
//! * помнит удачные запуски и их параметры в SQLite (`memory`), чтобы не спрашивать
//!   одно и то же дважды;
//! * по фразе человека находит действия в реестре (`planner`) и честно говорит, что из
//!   них выполнимо;
//! * читает папку моделей (`models`) и показывает, какие `.gguf` там лежат и целы ли они;
//! * скачивает файл модели через системный `curl` (`download`): сначала `.part`, потом
//!   проверка sha256, и только затем переименование;
//! * показывает, сколько занимают модели и сколько свободно на диске, и удаляет файл
//!   только после подтверждения человеком;
//! * умеет запускать локальный сервер модели и ждать от него ответа (`server`), а не
//!   только «процесс стартовал»; конкретные флаги `llama-server` живут в `llama`;
//! * знает, как это делается в 87 программах (`profiles`), и честно показывает, что из
//!   этого уже исполняется;
//! * вызывается из любой программы по `Ctrl+Alt+Space` (`hotkey`);
//! * разбирает систему: процессы и службы, автозапуск, диски и SMART, температуры,
//!   здоровье накопителей, свободное место, сеть и порты (`tools`);
//! * работает с файлами: создать, прочитать, записать, заменить, найти, сравнить,
//!   распаковать, сжать, отправить на сервер — с проверкой результата, а не с «готово»;
//! * прогоняет тесты проекта и ищет слово в коде (`dev-code`), сжимает видео через
//!   ffmpeg — а если ffmpeg нет, говорит об этом и не ставит его сама;
//! * ведёт очередь дел и петлю «сделать — посмотреть — поправить», помня счёт по цели.
//!
//! Чего ещё нет, и это сказано в интерфейсе, а не только здесь: сервера обновлений и
//! лицензий (M1.5, M7), моделей и голоса в комплекте — их приносит человек (M2, M3),
//! MCP-клиента (M4).

pub mod audit;
pub mod autostart;
pub mod backup;
pub mod budget;
pub mod container;
pub mod custom;
pub mod diagnostics;
pub mod download;
pub mod enginecheck;
pub mod evals;
pub mod executor;
pub mod flows;
pub mod fullscreen_now;
pub mod hand;
pub mod hold;
pub mod hotkey;
pub mod idle;
pub mod intent;
pub mod ipc;
pub mod isolation;
pub mod learn;
pub mod llama;
pub mod llm;
pub mod logging;
pub mod machine;
pub mod memory;
pub mod models;
pub mod osupdate;
pub mod perf;
pub mod places;
pub mod plan;
// Шаг 225: проверка WebView2 до первого окна. Без неё самый частый сбой
// установки — белое окно без причины.
pub mod pause;
pub mod people;
pub mod planner;
pub mod policy;
pub mod profiles;
pub mod readiness;
pub mod registry;
pub mod reply;
pub mod restricted;
pub mod roles;
pub mod runtime;
pub mod sandbox;
pub mod schedule;
pub mod selfcheck;
pub mod sentences;
pub mod server;
pub mod services;
pub mod session;
pub mod startup;
pub mod step;
pub mod stt;
pub mod stt_audio;
pub mod stt_http;
pub mod stt_session;
pub mod timing;
pub mod tools;
pub mod tray;
pub mod trial;
pub mod uia;
pub mod undo;
pub mod verifier;
pub mod wake;
pub mod weak;
pub mod webview2;
pub mod window;
pub mod window_place;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use tauri::{Emitter, Manager};

use audit::Audit;
use ipc::{AppState, Inner};
use memory::Memory;
use policy::PolicyState;
use registry::Registry;

/// Окно «нужен WebView2» — единственное, что можно показать без WebView2.
///
/// # Почему это не `eprintln!`
///
/// У релизной сборки нет консоли (`windows_subsystem = "windows"`): текст в
/// stderr не увидит никто. Окно — единственный канал, доступный в этот момент.
fn show_webview2_instruction() {
    // Записываем и в лог: `--self-check` и разбор жалоб потом скажут, что было.
    tracing::error!("WebView2 не найден — показана инструкция по установке");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // `mshta` умеет MessageBox без зависимостей и без консоли. Кавычки и
        // переводы строк экранируются: текст приходит из константы, но правило
        // одно для любого текста.
        let text = webview2::INSTRUCTION.replace('"', "'").replace('\n', " ");
        let script = format!("mshta.exe javascript:alert(\"{text}\");close();");
        let _ = std::process::Command::new("cmd")
            .args(["/C", &script])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW: без мелькающей консоли
            .status();
    }
    // Ещё и в файл — если окно показать не удалось (нет mshta, урезанная система).
    if let Ok(dir) = std::env::current_exe() {
        if let Some(parent) = dir.parent() {
            let path = parent.join("webview2-missing.txt");
            let _ = std::fs::write(&path, webview2::INSTRUCTION);
        }
    }
}

/// Окно «нужна Windows 10» — по той же причине, что и окно про WebView2: у
/// релизной сборки нет консоли, и текст в stderr не увидит никто.
fn show_old_windows() {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let text = webview2::OLD_WINDOWS.replace('"', "'").replace('\n', " ");
        let script = format!("mshta.exe javascript:alert(\"{text}\");close();");
        let _ = std::process::Command::new("cmd")
            .args(["/C", &script])
            .creation_flags(0x0800_0000)
            .status();
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let _ = std::fs::write(parent.join("windows-too-old.txt"), webview2::OLD_WINDOWS);
        }
    }
}

/// Незавершённое дело: что сохранит хук выхода.
///
/// Отдельное состояние, а не поле `AppState`: писать в него будут команды,
/// и брать блокировку на всё приложение ради номера шага незачем.
pub struct Unfinished(pub Arc<std::sync::Mutex<Option<session::Need>>>);

/// Пауза (шаг 441): одно состояние на всё приложение.
///
/// Отдельное состояние, а не флаг в `AppState`: ставить и снимать будет трей,
/// читать — все, кто что-то запускает. Внутри — `pause::Pause`, а не голый
/// флаг: человеку нужно ещё и «на паузе 12 мин», и когда её поставили.
pub struct Paused(pub Arc<std::sync::Mutex<pause::Pause>>);

impl Paused {
    /// На паузе ли сейчас. Испорченная блокировка = «да»: пусть лучше дело
    /// не запустится, чем запустится, когда человек сказал «не сейчас».
    pub fn is_on(&self) -> bool {
        self.0.lock().map(|state| state.paused).unwrap_or(true)
    }

    /// Поставить или снять. Возвращает новое состояние и слова для человека.
    #[cfg(test)]
    pub fn toggle(&self, now: i64) -> (bool, String) {
        let Ok(mut state) = self.0.lock() else {
            return (true, "пауза не переключается: состояние занято".to_string());
        };
        let paused = !state.paused;
        state.paused = paused;
        state.since_ms = if paused { now } else { 0 };
        let said = pause::say(*state, now, 0);
        (paused, said)
    }
}

/// На паузе ли приложение — из любого места, где есть `AppHandle`.
pub fn paused_now(handle: &tauri::AppHandle) -> bool {
    handle
        .try_state::<Paused>()
        .map(|state| state.is_on())
        .unwrap_or(false)
}

/// D-103: отказ создания или уборки не остаётся только в логах.
fn record_backup_attempt(warnings: &mut Vec<String>, result: Result<backup::Made, String>) {
    match result {
        Ok(made) => warnings.extend(made.notes),
        Err(error) => warnings.push(format!("снимок при запуске не создан: {error}")),
    }
    for warning in warnings.iter() {
        tracing::warn!(%warning, "резервная копия памяти");
    }
}

/// Отдать незавершённое, если оно есть. `None` — сохранять нечего.
///
/// Одна точка чтения: и хук выхода, и команда перед сном берут **одно и то же**
/// значение из памяти. Иначе «сохранить перед сном» читало бы файл с диска и
/// сохраняло вчерашнее дело поверх сегодняшнего.
pub fn unfinished_of(state: &Unfinished) -> Option<session::Need> {
    state.0.lock().ok().and_then(|guard| guard.clone())
}

#[tauri::command]
fn open_widget(app: tauri::AppHandle, hide_setup: bool) -> Result<(), String> {
    hotkey::reveal_widget(&app)?;
    if hide_setup {
        if let Some(window) = app.get_webview_window("main") {
            window.hide().map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn open_setup(app: tauri::AppHandle) {
    hotkey::reveal_main(&app);
}

pub fn run() {
    // Засечка до всего остального: «старт» — это от входа в main до окна,
    // и всё, что мы успели сделать, должно в него попасть (шаг 381).
    timing::mark_start();
    let log_file = logging::init();
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        log = %log_file.display(),
        "ZShelper запускается"
    );
    let app_dir = logging::ensure_app_dir();

    // Шаг 225: WebView2 — до `tauri::Builder`. Если движка нет, окно не откроется
    // вообще (или откроется белым), и человек не узнает ни причины, ни действия.
    // Проверка живёт здесь, потому что JS внутри WebView2 в этом случае не
    // запустится ни разу: проверка платформы на JavaScript тут бессильна.
    // Шаг 238: старая Windows — отказ **до** запуска окна, а не тихий отказ после.
    //
    // На 7 и 8.1 WebView2 не обновляется дальше Chromium 109, и «движок есть» не
    // значит «система подходит»: голос и часть возможностей там не поднимутся, а
    // человек будет искать причину в приложении.
    #[cfg(windows)]
    {
        let major = webview2::windows_major();
        if !webview2::supported(major) {
            tracing::error!(major = ?major, "слишком старая версия Windows");
            show_old_windows();
            std::process::exit(3);
        }
    }

    let webview = webview2::check();
    tracing::info!(webview = webview2::describe(webview), "проверка WebView2");
    if webview2::should_stop(webview) {
        // Окно с инструкцией — обычный MessageBox: он не зависит от WebView2,
        // поэтому в этом единственном случае и работает.
        show_webview2_instruction();
        std::process::exit(2);
    }

    // Реестр встроен в бинарник и проверен CI. Если он не разбирается — это
    // ошибка сборки, а не пользователя: лучше явно упасть на старте.
    let registry = Registry::load().expect("встроенный реестр обязан разбираться");
    tracing::info!(
        actions = registry.len(),
        domains = registry.stats().domains,
        verbs = registry.stats().verbs,
        tools = tools::all().len(),
        flows = flows::all().len(),
        "реестр загружен"
    );

    let app_dir_available = app_dir.is_some();
    let base = app_dir.unwrap_or_else(std::env::temp_dir);
    let audit = Audit::new(base.join("audit.jsonl"));

    // Журнал отката — рядом с журналом действий, но отвечает на другой вопрос: не «что
    // сделали», а «как вернуть». Без него приложение работает, просто не обещает откат.
    if !undo::init(base.join("undo.jsonl")) {
        tracing::warn!("журнал отката уже был открыт — вторая инициализация пропущена");
    }

    // Служебные файлы рук (например, базис замера «до/после») — там же, рядом с журналами:
    // человек ищет свои данные в одном месте, а не по трём.
    tools::set_scratch_dir(base.clone());

    // Временная память изолирована, но не является постоянным хранилищем.
    // Предупреждение необходимо: часть других функций ещё работает в этом режиме.
    // Копия делается ДО открытия: если открыть битую базу и копировать после,
    // копия будет битой. Пять копий — предел, чтобы папка данных не стала складом.
    let mut memory_note: Option<String> = None;

    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0);
    // Метка в секундах, а не в человеческом виде: у нас нет календаря в зависимостях,
    // а придумывать свой — значит ошибиться в високосном году. Секунды сортируются
    // по имени так же честно, и их видно в `backups/` без разбора.
    let stamp = format!("{seconds:012}");
    let database_path = base.join("memory.db");
    let source_existed = app_dir_available && database_path.exists();
    let mut backup_warnings: Vec<String> = Vec::new();
    // Нет исходной базы при первом запуске — не ошибка; снимок после создания.
    if source_existed {
        record_backup_attempt(
            &mut backup_warnings,
            backup::make(
                &database_path,
                &backup::dir(&base),
                &stamp,
                (seconds % u32::MAX as u64) as u32,
                backup::KEEP,
            ),
        );
    }

    let memory = if !app_dir_available {
        memory_note = Some("Папка данных приложения недоступна. Основная история и резервные копии не открыты; используется временная база в памяти процесса. Записи во временную базу, в том числе некоторые настройки и роли, исчезнут после закрытия приложения; запуск планов запрещён. Сохраните файлы базы и не заменяйте их наугад.".to_string());
        Memory::open_ephemeral().expect("временная память обязана открыться")
    } else {
        match Memory::open(database_path.clone()) {
            Ok(memory) => memory,
            Err(error) => {
                tracing::warn!(%error, "память недоступна — продолжаю без неё");
                // Говорим три вещи, и все три человеку нужны: что случилось, что
                // теперь будет и что можно сделать. Строки собираются по одной:
                // длинный литерал с переносами однажды уже превратился в текст с
                // тридцатью шестью пробелами посреди фразы, и человек это прочитал.
                let schema_unknown = error.is_unrecognized_schema();
                let mut note = format!(
                "База памяти не открылась: {error}. История основной базы недоступна; используется \
временная база в памяти процесса. Записи во временную базу, в том числе некоторые настройки и роли, исчезнут после закрытия приложения; запуск планов запрещён."
            );
                if schema_unknown {
                    note.push_str("\n\nНе заменяйте и не восстанавливайте базу наугад. Откройте приложение совместимой версии и сохраните копию данных; автоматический ремонт отключён.");
                } else {
                    match backup::best_usable(&backup::dir(&base)) {
                    Ok(Some(copy)) => note.push_str(&format!(
                        "\n\nЕсть проверенная на целостность копия ({}, {} КБ): её можно увидеть в разделе \
«Резервные копии памяти». Восстановление в приложении временно отключено.",
                        copy.file, copy.bytes / 1024
                    )),
                    Ok(None) => note.push_str("\n\nПроверенную копию найти не удалось. Сохраните файлы для разбора."),
                    Err(_) => note.push_str("\n\nСписок копий прочитать не удалось; сохраните файлы для разбора."),
                }
                }
                memory_note = Some(note);
                Memory::open_ephemeral().expect("временная память обязана открыться")
            }
        }
    };

    // На первом запуске сохраняем созданную основную базу, не временную.
    if !source_existed {
        if memory_note.is_none() {
            record_backup_attempt(
                &mut backup_warnings,
                backup::make(
                    &database_path,
                    &backup::dir(&base),
                    &stamp,
                    (seconds % u32::MAX as u64) as u32,
                    backup::KEEP,
                ),
            );
        } else {
            backup_warnings.push("снимок не создан: основная база не открылась".to_string());
        }
    }
    let backup_note = if backup_warnings.is_empty() {
        None
    } else {
        Some(backup_warnings.join("; "))
    };

    let state = AppState {
        inner: Arc::new(Inner {
            registry,
            audit,
            memory,
            models_dir: models::dir(&base),
            base_dir: base.clone(),
            app_dir_available,
            engine: std::sync::Mutex::new(None),
            asr: Arc::default(),
            policy: PolicyState::new(),
            cancel: AtomicBool::new(false),
            presence: std::sync::Mutex::new(None),
            engine_idle: std::sync::Mutex::new(crate::idle::Idle::default()),
            memory_note,
            backup_note,
            memory_repair_allowed: false,
        }),
        log_file: log_file.display().to_string(),
    };

    tauri::Builder::default()
        // Второй запуск не открывает второе приложение: показываем уже работающее.
        // Без этого трей и горячая клавиша удваиваются, а журнал пишется из двух мест.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            tracing::info!("повторный запуск — показываю открытое окно");
            if app
                .get_webview_window("main")
                .and_then(|window| window.is_visible().ok())
                .unwrap_or(false)
            {
                hotkey::reveal_main(app);
            } else if let Err(error) = hotkey::reveal_widget(app) {
                tracing::warn!(%error, "панель не открылась при повторном запуске");
            }
        }))
        .manage(state)
        // Незавершённое дело: обновляется командами, читается при выходе. Без
        // этого «сохранить при выключении» — обещание без содержимого.
        .manage(Unfinished(Arc::new(std::sync::Mutex::new(None))))
        .manage(Paused(Arc::new(std::sync::Mutex::new(
            pause::Pause::default(),
        ))))
        .invoke_handler(tauri::generate_handler![
            open_widget,
            open_setup,
            ipc::registry_snapshot,
            ipc::app_status,
            ipc::list_tools,
            ipc::list_flows,
            ipc::audit_tail,
            ipc::memory_runs,
            ipc::plan_for,
            ipc::list_models,
            ipc::verify_model,
            ipc::download_model,
            ipc::cancel_download,
            ipc::download_progress,
            ipc::readiness_status,
            ipc::network_addresses,
            ipc::probe_network,
            ipc::download_runtime,
            ipc::remove_runtime,
            ipc::smoke_check,
            ipc::after_wake,
            ipc::remove_model,
            ipc::remove_everything,
            ipc::think_stream,
            ipc::say,
            ipc::memory_backups,
            ipc::diagnostics_pack,
            ipc::memory_restore,
            ipc::engine_status,
            ipc::start_engine,
            ipc::stop_engine,
            ipc::list_roles,
            ipc::assign_role,
            ipc::clear_role,
            ipc::check_plan,
            ipc::save_plan,
            ipc::last_plan,
            ipc::draft_plan,
            ipc::fill_plan,
            ipc::request_learning,
            ipc::learning_requests,
            ipc::search_episodes,
            ipc::plan_checkpoint,
            ipc::plans_needing_review,
            ipc::all_plans_needing_review,
            ipc::acknowledge_stopped_plan,
            ipc::run_plan,
            ipc::speech_status,
            ipc::set_voice_tray_status,
            ipc::isolation_status,
            ipc::foreground_window,
            ipc::data_places,
            ipc::data_totals,
            ipc::resource_report,
            ipc::self_check,
            ipc::repair,
            ipc::repair_memory,
            ipc::undo_report,
            ipc::undo_apply,
            ipc::schedules,
            ipc::schedule_add,
            ipc::schedule_pause,
            ipc::schedule_policy,
            ipc::paused,
            ipc::set_paused,
            ipc::pause_explains,
            ipc::startup_status,
            ipc::startup_set_quiet,
            ipc::unfinished_set,
            ipc::unfinished,
            ipc::unfinished_forget,
            ipc::unfinished_save,
            ipc::people,
            ipc::person_add,
            ipc::person_switch,
            ipc::person_remove,
            ipc::rollback_file,
            ipc::when_then_rules,
            ipc::when_then_add,
            ipc::when_then_set_on,
            ipc::when_then_remove,
            ipc::schedule_remove,
            ipc::hotkey_current,
            ipc::hotkey_assign,
            ipc::autostart_status,
            ipc::autostart_enable,
            ipc::autostart_disable,
            ipc::ui_dump,
            ipc::ui_press,
            ipc::ui_type,
            ipc::machine_state,
            ipc::declare_presence,
            ipc::model_prompt,
            ipc::think,
            ipc::draft_hand,
            ipc::hand_drafts,
            ipc::trial_hand,
            ipc::trial_report,
            ipc::adopt_hand,
            ipc::custom_hands,
            ipc::remove_custom_hand,
            ipc::run_custom_hand,
            ipc::custom_run_report,
            ipc::forget_hand,
            ipc::facts,
            ipc::remember_fact,
            ipc::forget_fact,
            ipc::begin_transcription,
            ipc::cancel_transcription,
            ipc::transcribe_local,
            ipc::list_profiles,
            ipc::policy_for,
            ipc::confirm_tool,
            ipc::run_tool,
            ipc::cancel_tool
        ])
        .setup(|app| {
            // Способ запуска решает, показывать ли окно — до того, как человек
            // увидит что-либо (шаг 77). Решение принимается здесь, а не в
            // настройках: двойной клик по ярлыку обязан показать окно.
            let args: Vec<String> = std::env::args().skip(1).collect();
            let first_run = startup::take_first_run();
            let start = startup::decide(&args, first_run, startup::quiet_setting());
            tracing::info!(
                window = start.window,
                hint = start.hint,
                said = start.said,
                "старт"
            );
            if !start.window {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            // Начальное положение у правого нижнего края; системный заголовок
            // позволяет переместить панель. При скрытии окно не уничтожается.
            if let Some(widget) = app.get_webview_window("widget") {
                if let (Ok(Some(monitor)), Ok(size)) =
                    (widget.primary_monitor(), widget.outer_size())
                {
                    let origin = monitor.position();
                    let area = monitor.size();
                    let x = origin.x + area.width.saturating_sub(size.width + 24) as i32;
                    let y = origin.y + area.height.saturating_sub(size.height + 80) as i32;
                    let _ = widget.set_position(tauri::PhysicalPosition::new(x, y));
                }
            }
            hotkey::install(app);
            if let Err(error) = tray::install(app.handle()) {
                // Без трея приложение работает — окно открыто, логи есть.
                tracing::warn!(%error, "трей не установлен");
            }
            Ok(())
        })
        // Готовность окна — это загруженная страница, а не созданное окно: пустое
        // окно на экране ещё ничего не показывает, и считать старт по нему значит
        // хвалить себя за то, чего человек не видел (шаги 381/399).
        .on_page_load(|webview, payload| {
            // Обработчик получает `Webview`, а не `Window`: параметр назван по типу,
            // чтобы это не приходилось выяснять по компилятору.
            if webview.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            {
                timing::mark_window_ready();
            }
        })
        // Место окна восстанавливаем после загрузки страницы: до неё окно ещё
        // не имеет нужных размеров, и «вернуть на экран» нечего.
        .on_page_load(|webview, payload| {
            if webview.label() != "main"
                || !matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
            {
                return;
            }
            let window = webview.window();
            let Some(saved) = window_place::load() else {
                return;
            };
            let Some(list) = window_place::monitors(&window) else {
                return;
            };
            let (placed, moved, why) = window_place::place(saved, &list);
            if !moved {
                return;
            }
            tracing::info!(%why, "окно возвращено на экран");
            if let Err(error) = window.set_position(tauri::LogicalPosition::new(placed.x, placed.y))
            {
                tracing::warn!(%error, "окно не удалось вернуть на экран");
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "widget" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    if let Err(error) = window.app_handle().emit("voice://stop", ()) {
                        tracing::warn!(%error, "микрофон не остановлен");
                    }
                    if let Err(error) = window.hide() {
                        tracing::warn!(%error, "панель не скрылась");
                    }
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            // Место — до скрытия: скрытое окно уже не отдаёт координаты.
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                let position = window.outer_position();
                let size = window.inner_size();
                let scale = window.scale_factor().unwrap_or(1.0);
                if let (Ok(position), Ok(size)) = (position, size) {
                    let placed = window_place::Box4 {
                        x: (f64::from(position.x) / scale).round() as i32,
                        y: (f64::from(position.y) / scale).round() as i32,
                        width: (f64::from(size.width) / scale).round() as u32,
                        height: (f64::from(size.height) / scale).round() as u32,
                    };
                    if let Err(error) = window_place::save(placed) {
                        tracing::warn!(%error, "место окна не сохранено");
                    }
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // X означает «убрать окно»: выход — только явным пунктом трея,
                // иначе скрытый PTT исчез бы вместе с окном.
                api.prevent_close();
                if let Err(error) = window.hide() {
                    tracing::warn!(%error, "окно не удалось скрыть при закрытии");
                } else if let Err(error) = hotkey::reveal_widget(window.app_handle()) {
                    tracing::warn!(%error, "панель не открылась при закрытии настройки");
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("приложение не собралось")
        .run(|app, event| {
            // Движок — дочерний процесс: закрыть окно и оставить его работать нельзя,
            // иначе следующий запуск найдёт занятый порт и «чужой» сервер.
            if !matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                return;
            }

            // Незавершённое дело — до остановки движка: у нас секунды, и
            // сохранить номер шага важнее, чем аккуратно погасить сервер.
            let unfinished = app
                .try_state::<Unfinished>()
                .and_then(|state| unfinished_of(&state));
            if let Some(need) = unfinished {
                let saved = session::save_now(&need);
                tracing::info!(said = %saved.said, "незавершённое сохранено при выходе");
            }

            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            state.inner.asr.shutdown();
            let taken = state
                .inner
                .engine
                .lock()
                .ok()
                .and_then(|mut guard| guard.take());
            let Some(mut server) = taken else { return };

            match server.stop() {
                Ok(()) => tracing::info!("движок остановлен при выходе"),
                Err(error) => tracing::warn!(%error, "движок не остановился при выходе"),
            }
        });
}

#[cfg(test)]
mod backup_warning_tests {
    use super::*;

    /// D-103, шаг 193: ошибки создания и неполная уборка попадают в статус.
    #[test]
    fn snapshot_failure_and_rotation_warning_are_preserved() {
        let mut warnings = Vec::new();
        record_backup_attempt(&mut warnings, Err("write failed".into()));
        assert!(warnings[0].contains("снимок при запуске не создан"));
        assert!(warnings[0].contains("write failed"));
        record_backup_attempt(
            &mut warnings,
            Ok(backup::Made {
                path: std::path::PathBuf::from("fixture.db"),
                bytes: 1,
                notes: vec!["rotation uncertain".into()],
            }),
        );
        assert_eq!(warnings.len(), 2);
        assert_eq!(warnings[1], "rotation uncertain");
    }
}

#[cfg(test)]
mod pause_state_tests {
    use super::*;

    fn fresh() -> Paused {
        Paused(Arc::new(std::sync::Mutex::new(pause::Pause::default())))
    }

    #[test]
    fn a_toggle_turns_it_on_and_off_with_one_click() {
        // Один пункт меню — одно нажатие. Двух пунктов «поставить» и «снять»
        // нет, поэтому переключение обязано работать в обе стороны.
        let state = fresh();
        assert!(!state.is_on());
        let (on, said) = state.toggle(1_000);
        assert!(on);
        assert!(said.starts_with("на паузе:"), "слова на паузе: {said}");
        let (off, said) = state.toggle(2_000);
        assert!(!off);
        assert!(said.is_empty());
        assert!(!state.is_on());
    }

    #[test]
    fn a_pause_remembers_when_it_started() {
        // «На паузе 12 мин» — не украшение: по этому числу человек решает,
        // не забыл ли он снять паузу.
        let state = fresh();
        state.toggle(60_000);
        let guard = state.0.lock().unwrap();
        assert_eq!(guard.since_ms, 60_000);
        drop(guard);
        state.toggle(120_000);
        assert_eq!(state.0.lock().unwrap().since_ms, 0);
    }
}
