//! Память приложения: SQLite рядом с журналом и логами.
//!
//! Зачем отдельная база, если есть `audit.jsonl`: журнал отвечает на вопрос «что
//! произошло» и пишется построчно, чтобы пережить падение. Память отвечает на другой
//! вопрос — «что я об этом уже знаю»: какие запуски были, чем кончился каждый шаг,
//! какие параметры работали в прошлый раз. Это нужно планировщику и интерфейсу, и
//! это нельзя вычитать из плоского лога без боли.
//!
//! Правила:
//! * значения параметров, которые человек ввёл, хранятся, только если запуск удался —
//!   неудачный ввод не должен подставляться в следующий раз;
//! * секретов здесь нет по построению: инструменты принимают пути и маски, а не пароли;
//! * схема версионируется через `PRAGMA user_version`, миграции идемпотентны.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use sha2::{Digest, Sha256};

/// Версия схемы. Поднимается вместе с новой миграцией в `migrate`.
pub const SCHEMA_VERSION: i64 = 3;

#[derive(Debug, thiserror::Error)]
pub enum MemoryError {
    #[error("база не открылась: {0}")]
    Open(#[from] rusqlite::Error),
    #[error("путь базы не создан: {0}")]
    Path(String),
    #[error("найден незавершённый или нерассмотренный остановленный запуск с этой целью. Результат может быть неизвестен: проверьте изменения и откройте раздел «Проверка остановленных планов» в журнале. Незавершённый запуск может ещё идти, его нельзя разрешить в интерфейсе")]
    RecoveryUncertain,
    #[error("запись запуска не найдена или уже завершена")]
    RunMissing,
    #[error("запись изменилась, не завершена или уже отмечена: перечитайте её перед решением")]
    ReviewChanged,
    #[error("не удалось подготовить снимок записи: {0}")]
    Snapshot(String),
    #[error("записанные шаги не подтверждают полный отчёт плана")]
    PlanIncomplete,
    #[error("схема памяти {found} новее поддерживаемой {supported}; откройте базу более новой версией приложения")]
    SchemaTooNew { found: i64, supported: i64 },
    #[error("в непустой базе отсутствует номер схемы; её происхождение неизвестно")]
    SchemaUnversioned,
    #[error("не удалось проверить версию схемы памяти: {0}")]
    SchemaUnknown(String),
    /// Файл открылся, но база внутри битая. Отдельная ошибка, потому что действие
    /// человека другое: не «проверьте путь», а «база повреждена, вот копия».
    #[error("база повреждена: {0}")]
    Corrupt(String),
}

impl MemoryError {
    /// Не заменять базу, если версию не удалось надёжно определить.
    pub fn permits_automatic_repair(&self) -> bool {
        !matches!(
            self,
            Self::SchemaTooNew { .. } | Self::SchemaUnversioned | Self::SchemaUnknown(_)
        )
    }
}

/// Один шаг запуска: что сделали, чем кончилось, чем это подтверждено.
#[derive(Debug, Clone, Serialize)]
pub struct RunStep {
    pub position: i64,
    pub tool: String,
    pub ok: bool,
    pub reason: String,
    pub evidence: String,
}

/// Один запуск: инструмент, сценарий, скачивание. `finished_ms` пуст, пока он идёт.
#[derive(Debug, Clone, Serialize)]
pub struct RunRecord {
    pub id: i64,
    pub kind: String,
    pub subject: String,
    pub started_ms: u64,
    pub finished_ms: Option<u64>,
    pub outcome: String,
    /// Шаги по порядку. Пусто у запусков без шагов (например, скачивания).
    pub steps: Vec<RunStep>,
    /// Сессия, в которой шло дело. По ней откат знает, что отменять; пусто у
    /// запусков, записанных до этой возможности.
    pub session: String,
}

/// Запись для решения человека. Снимок защищает от подтверждения устаревших данных,
/// но не удостоверяет, что проверка изменений в мире действительно проведена.
#[derive(Debug, Serialize)]
pub struct PlanReviewCandidate {
    pub run: RunRecord,
    pub snapshot: String,
}

/// Одна страница блокирующих записей; курсор — id последней показанной записи.
#[derive(Debug, Serialize)]
pub struct PlanReviewPage {
    pub records: Vec<PlanReviewCandidate>,
    pub next_before: Option<i64>,
}

/// Найденный эпизод: запуск и слова запроса, которые в нём действительно есть.
///
/// `matched` возвращается, чтобы интерфейс мог сказать, *почему* запуск нашёлся. Без
/// этого поиск по памяти выглядит как гадание.
#[derive(Debug, Clone, Serialize)]
pub struct Episode {
    pub run: RunRecord,
    pub matched: Vec<String>,
}

/// Сколько запусков просматривает поиск. Память — не полнотекстовый индекс: честный
/// предел лучше, чем запрос, который однажды начнёт тормозить незаметно.
pub const SEARCH_DEPTH: usize = 2000;

/// Память приложения. `Connection` не `Sync`, поэтому он под мьютексом: команды
/// ядра приходят из разных потоков, а база одна.
pub struct Memory {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Memory {
    /// Открывает (и при необходимости создаёт) базу. Схема приводится к текущей версии.
    pub fn open(path: PathBuf) -> Result<Self, MemoryError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| MemoryError::Path(error.to_string()))?;
        }

        let conn = Connection::open(&path)?;
        // Целостность проверяется до миграций: `ALTER` по битой базе превращает
        // «повреждён один индекс» в «файл не открывается вовсе». Проверка
        // быстрая (`quick_check`), а не `integrity_check`: полный проход по
        // гигабайтной базе задерживал бы запуск на секунды.
        check_schema_compatibility(&conn)?;
        check_integrity(&conn)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
        migrate(&conn)?;

        Ok(Self {
            conn: Mutex::new(conn),
            path,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Начинает запуск. Возвращает его номер для шагов и завершения.
    pub fn start_run(&self, kind: &str, subject: &str) -> Result<i64, MemoryError> {
        self.start_run_in(kind, subject, "")
    }

    /// Запуск с сессией — шаг 364.
    ///
    /// Зачем: из дела нужен переход к откату **того, что оно сделало**. Откат
    /// живёт по сессиям, и без сессии в запуске связать их нечем — остаётся
    /// только «время», а по времени откат берёт чужое.
    pub fn start_run_in(
        &self,
        kind: &str,
        subject: &str,
        session: &str,
    ) -> Result<i64, MemoryError> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO runs (kind, subject, started_ms, outcome, session) VALUES (?1, ?2, ?3, 'running', ?4)",
            params![kind, subject, now_ms(), session],
        )?;
        Ok(conn.last_insert_rowid())
    }

    /// D-091: проверка и создание выполняются в одной транзакции SQLite.
    /// Совпадение цели не доказывает совпадения планов; незавершённый или
    /// нерассмотренный остановленный запуск блокирует новый в той же базе.
    pub fn start_plan_checked(&self, goal: &str, session: &str) -> Result<i64, MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if blocking_plan(&tx, goal)?.is_some() {
            return Err(MemoryError::RecoveryUncertain);
        }
        tx.execute(
            "INSERT INTO runs (kind, subject, started_ms, outcome, session) VALUES ('plan', ?1, ?2, 'running', ?3)",
            params![goal, now_ms(), session],
        )?;
        let id = tx.last_insert_rowid();
        tx.commit()?;
        Ok(id)
    }

    /// Закрывает запуск и убирает старые завершённые записи атомарно.
    /// Если уборка или сохранение итога не удались, незавершённый запуск
    /// остаётся виден; его нельзя ошибочно принять за разрешение на повтор.
    pub fn finish_run(&self, run_id: i64, outcome: &str) -> Result<(), MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let updated = tx.execute(
            "UPDATE runs SET finished_ms = ?2, outcome = ?3 WHERE id = ?1 AND finished_ms IS NULL",
            params![run_id, now_ms(), outcome],
        )?;
        if updated != 1 {
            return Err(MemoryError::RunMissing);
        }
        prune(&tx, MAX_RUNS)?;
        tx.commit()?;
        Ok(())
    }

    /// D-100: успешный итог и сверка записанных шагов фиксируются в одной
    /// транзакции. Неполный отчёт оставляет запуск незавершённым и блокирующим.
    pub fn finish_plan_checked(&self, run_id: i64, expected: &[&str]) -> Result<(), MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let run = run_by_id(&tx, run_id)?.ok_or(MemoryError::RunMissing)?;
        if run.kind != "plan" || run.finished_ms.is_some() {
            return Err(MemoryError::RunMissing);
        }
        let matching = {
            let mut statement =
                tx.prepare("SELECT position, tool, ok FROM steps WHERE run_id = ?1 ORDER BY id")?;
            let rows = statement
                .query_map(params![run_id], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            !expected.is_empty()
                && rows.len() == expected.len()
                && rows.iter().zip(expected).enumerate().all(
                    |(index, ((position, tool, ok), key))| {
                        *position == (index + 1) as i64 && *ok == 1 && tool == key.trim()
                    },
                )
        };
        if !matching {
            return Err(MemoryError::PlanIncomplete);
        }
        let changed = tx.execute(
            "UPDATE runs SET finished_ms = ?2, outcome = 'ok' WHERE id = ?1 AND finished_ms IS NULL",
            params![run_id, now_ms()],
        )?;
        if changed != 1 {
            return Err(MemoryError::RunMissing);
        }
        prune(&tx, MAX_RUNS)?;
        tx.commit()?;
        Ok(())
    }

    /// Записывает шаг запуска. `evidence` — короткое описание доказательства.
    pub fn add_step(
        &self,
        run_id: i64,
        position: i64,
        tool: &str,
        ok: bool,
        reason: &str,
        evidence: &str,
    ) -> Result<(), MemoryError> {
        let conn = self.lock();
        let inserted = conn.execute(
            "INSERT INTO steps (run_id, position, tool, ok, reason, evidence)
             SELECT id, ?2, ?3, ?4, ?5, ?6 FROM runs WHERE id = ?1 AND finished_ms IS NULL",
            params![run_id, position, tool, ok as i64, reason, evidence],
        )?;
        if inserted != 1 {
            return Err(MemoryError::RunMissing);
        }
        Ok(())
    }

    /// Значение факта по ключу. Факты — это «что я об этом знаю»: прошлые параметры,
    /// известный хеш файла модели. Нет значения — нет и догадок.
    pub fn fact(&self, key: &str) -> Option<String> {
        let conn = self.lock();
        conn.query_row(
            "SELECT value FROM facts WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .ok()
    }

    /// Пишет факт. Повторная запись обновляет значение и время, а не заводит вторую строку.
    pub fn remember(&self, key: &str, value: &str) -> Result<(), MemoryError> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO facts (key, value, updated_ms) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = ?2, updated_ms = ?3",
            params![key, value, now_ms()],
        )?;
        Ok(())
    }

    /// Забывает факт. Нужно, когда сам предмет исчез: помнить хеш удалённого файла
    /// значит помнить то, чего нет.
    pub fn forget(&self, key: &str) -> Result<(), MemoryError> {
        let conn = self.lock();
        conn.execute("DELETE FROM facts WHERE key = ?1", params![key])?;
        Ok(())
    }

    /// Все факты, по ключу. Пустой список означает успешное чтение пустой базы.
    /// Ошибка запроса или отдельной строки не превращается в пустоту или неполный список.
    pub fn facts(&self) -> Result<Vec<(String, String)>, MemoryError> {
        let conn = self.lock();
        let mut statement = conn.prepare("SELECT key, value FROM facts ORDER BY key")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(MemoryError::from)
    }

    /// Проверенное чтение по буквальному префиксу: ошибки не становятся пустым списком.
    pub fn checked_facts_with_prefix(
        &self,
        prefix: &str,
    ) -> Result<Vec<(String, String)>, MemoryError> {
        let conn = self.lock();
        let mut statement = conn.prepare(
            "SELECT key, value FROM facts WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key",
        )?;
        let rows = statement.query_map(params![prefix], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(MemoryError::from)
    }

    /// Все факты с заданным началом ключа: так читаются списки («чему учиться»),
    /// не заводя под них отдельной таблицы.
    pub fn facts_with_prefix(&self, prefix: &str) -> Vec<(String, String)> {
        let conn = self.lock();
        let mut statement =
            match conn.prepare("SELECT key, value FROM facts WHERE key LIKE ?1 ORDER BY key") {
                Ok(statement) => statement,
                Err(_) => return Vec::new(),
            };

        let pattern = format!("{prefix}%");
        let rows = statement.query_map(params![pattern], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        });

        match rows {
            Ok(rows) => rows.filter_map(Result::ok).collect(),
            Err(_) => Vec::new(),
        }
    }

    /// Запоминает параметры удачного запуска — их подставит интерфейс в следующий раз.
    pub fn remember_params(
        &self,
        tool: &str,
        values: &BTreeMap<String, String>,
    ) -> Result<(), MemoryError> {
        let value = serde_json::to_string(values).unwrap_or_else(|_| "{}".to_string());
        self.remember(&format!("params:{tool}"), &value)
    }

    /// Прошлые удачные параметры инструмента. Битый JSON — это «нет данных», а не паника.
    pub fn last_params(&self, tool: &str) -> Option<BTreeMap<String, String>> {
        let value = self.fact(&format!("params:{tool}"))?;
        serde_json::from_str(&value).ok()
    }

    /// Последние запуски, новые сверху, вместе с шагами.
    ///
    /// Шаги читаются отдельным запросом на запуск: запусков в списке единицы, а
    /// соединение таблиц здесь усложнило бы чтение ради экономии, которой не видно.
    pub fn recent_runs(&self, limit: usize) -> Result<Vec<RunRecord>, MemoryError> {
        let conn = self.lock();
        let mut runs: Vec<RunRecord> = {
            let mut statement = conn.prepare(
                "SELECT id, kind, subject, started_ms, finished_ms, outcome, session
                 FROM runs ORDER BY id DESC LIMIT ?1",
            )?;
            let rows = statement.query_map(params![limit as i64], |row| {
                Ok(RunRecord {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    subject: row.get(2)?,
                    started_ms: row.get(3)?,
                    finished_ms: row.get(4)?,
                    outcome: row.get(5)?,
                    session: row.get(6)?,
                    steps: Vec::new(),
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        for run in &mut runs {
            run.steps = steps_for(&conn, run.id)?;
        }

        Ok(runs)
    }

    /// Проверить, есть ли незавершённый или нерассмотренный запуск с той же целью.
    ///
    /// По одной цели и записанным после выполнения шагам нельзя доказать, что
    /// новый план совпадает со старым, или что текущий шаг не изменил мир до
    /// сбоя. Поэтому такие запуски требуют проверки человеком.
    /// `total` остаётся в API для совместимости, но не доказывает идентичность.
    pub fn checkpoint_for(&self, goal: &str, _total: usize) -> Result<Option<usize>, MemoryError> {
        let conn = self.lock();
        let run_id = blocking_plan(&conn, goal)?;
        let Some(run_id) = run_id else {
            return Ok(None);
        };
        // Сохраняем различие ошибок чтения и неизвестного результата запуска.
        let _ = steps_for(&conn, run_id)?;
        Err(MemoryError::RecoveryUncertain)
    }

    /// D-096: поиск именно блокирующих записей, а не последних N дел вообще.
    /// Снимок включает шаги и нужен для отказа при изменении между показом и решением.
    pub fn plans_needing_review(
        &self,
        goal: &str,
    ) -> Result<Vec<PlanReviewCandidate>, MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let ids: Vec<i64> = {
            let mut statement = tx.prepare(
                "SELECT r.id FROM runs r WHERE r.kind = 'plan' AND TRIM(r.subject) = TRIM(?1)
                 AND (r.finished_ms IS NULL OR (r.outcome <> 'ok' AND NOT EXISTS
                    (SELECT 1 FROM plan_reviews p WHERE p.run_id = r.id)))
                 ORDER BY r.id DESC LIMIT 100",
            )?;
            let rows = statement.query_map(params![goal], |row| row.get(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let mut result = Vec::with_capacity(ids.len());
        for id in ids {
            let run = run_by_id(&tx, id)?.ok_or(MemoryError::ReviewChanged)?;
            let snapshot = plan_snapshot(&run)?;
            result.push(PlanReviewCandidate { run, snapshot });
        }
        tx.commit()?;
        Ok(result)
    }

    /// D-098: поиск всех блокирующих записей не зависит от знания цели и
    /// не ограничен последними запусками истории. Страницы — живые снимки.
    pub fn all_plans_needing_review(
        &self,
        before: Option<i64>,
    ) -> Result<PlanReviewPage, MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let mut ids: Vec<i64> = {
            let mut statement = tx.prepare(
                "SELECT r.id FROM runs r WHERE r.kind = 'plan' AND (?1 IS NULL OR r.id < ?1)
                 AND (r.finished_ms IS NULL OR (r.outcome <> 'ok' AND NOT EXISTS
                   (SELECT 1 FROM plan_reviews p WHERE p.run_id = r.id)))
                 ORDER BY r.id DESC LIMIT 51",
            )?;
            let rows = statement.query_map(params![before], |row| row.get(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let has_more = ids.len() > 50;
        ids.truncate(50);
        let mut records = Vec::with_capacity(ids.len());
        for id in ids {
            let run = run_by_id(&tx, id)?.ok_or(MemoryError::ReviewChanged)?;
            let snapshot = plan_snapshot(&run)?;
            records.push(PlanReviewCandidate { run, snapshot });
        }
        let next_before = if has_more {
            records.last().map(|item| item.run.id)
        } else {
            None
        };
        tx.commit()?;
        Ok(PlanReviewPage {
            records,
            next_before,
        })
    }

    /// Только завершённый неуспешный запуск можно отметить как рассмотренный.
    /// Незавершённый может ещё работать: его нельзя разрешить этой командой.
    /// Снимок и запись отметки проверяются в одной write-транзакции.
    pub fn acknowledge_stopped_plan(&self, id: i64, snapshot: &str) -> Result<(), MemoryError> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let run = run_by_id(&tx, id)?.ok_or(MemoryError::ReviewChanged)?;
        if run.kind != "plan"
            || run.finished_ms.is_none()
            || run.outcome == "ok"
            || plan_snapshot(&run)? != snapshot
        {
            return Err(MemoryError::ReviewChanged);
        }
        let changed = tx.execute(
            "INSERT INTO plan_reviews (run_id, reviewed_ms) VALUES (?1, ?2) ON CONFLICT(run_id) DO NOTHING",
            params![id, now_ms()],
        )?;
        if changed != 1 {
            return Err(MemoryError::ReviewChanged);
        }
        tx.commit()?;
        Ok(())
    }

    /// Ищет прошлые запуски по словам: «что я делал с этой папкой?».
    ///
    /// Правила нарочно простые и проверяемые: запрос режется на слова (короче двух
    /// букв — не слова), каждое слово обязано найтись в запуске. Поэтому два слова
    /// сужают ответ, а не расширяют его: поиск здесь — фильтр, а не угадывание.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Episode>, MemoryError> {
        let words = words(query);
        if words.is_empty() {
            return Ok(Vec::new());
        }

        let runs = self.recent_runs(SEARCH_DEPTH)?;
        let mut found: Vec<(usize, Episode)> = Vec::new();

        for run in runs {
            let haystack = haystack(&run);
            // Сравнение по началу слова, а не по вхождению подстроки:
            // «загрузки» иначе не находит «уборка в загрузках». Человек
            // говорит в именительном падеже, а запись может быть в любом.
            let matched: Vec<String> = words
                .iter()
                .filter(|word| contains_word(&haystack, word))
                .cloned()
                .collect();

            // Раньше требовалось совпадение **всех** слов — и «то, что было
            // вчера про диск» не находило ничего, потому что «было», «вчера»
            // и «про» в записях не встречаются. Фраза человека — не запрос к
            // базе: в ней есть служебные слова, и они не должны обнулять поиск.
            //
            // Теперь: засчитывается запуск, где нашлось **содержательное**
            // слово (не из служебных), а служебные только не мешают. Если все
            // слова служебные («что было вчера»), ищем по любому совпадению.
            if matched.is_empty() {
                continue;
            }
            let strong = matched.iter().filter(|word| !is_filler(word)).count();
            if strong > 0 || words.iter().all(|word| is_filler(word)) {
                found.push((strong, Episode { run, matched }));
            }
        }

        // Больше содержательных совпадений — выше: «про диск» должен идти
        // раньше, чем совпадение по одному «было». Сортировка устойчивая, и
        // при равном счёте порядок остаётся прежним — новые сверху.
        found.sort_by_key(|(strong, _)| std::cmp::Reverse(*strong));
        Ok(found
            .into_iter()
            .take(limit)
            .map(|(_, episode)| episode)
            .collect())
    }

    /// Версия схемы — то, что записано в файле, а не в константе.
    pub fn schema_version(&self) -> i64 {
        let conn = self.lock();
        conn.query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap_or(0)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        // Отравленный мьютекс означает панику в другом потоке; база от этого не портится,
        // а терять память целиком хуже, чем продолжить с ней.
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Проверить целостность базы и сказать о повреждении по-человечески.
///
/// `quick_check` возвращает одну строку `ok`, если всё цело, и список проблем
/// иначе. Отсутствие строки (пустой результат) — тоже проблема: молча продолжать
/// с базой, о которой ничего не известно, значит потерять данные тихо.
///
/// `PRAGMA` не может параметризоваться, поэтому строка запроса — константа, а не
/// собранная из чего-либо: подстановки здесь нет и быть не может.
pub fn check_integrity(conn: &Connection) -> Result<(), MemoryError> {
    let answer: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|error| MemoryError::Corrupt(error.to_string()))?;

    if answer.trim().eq_ignore_ascii_case("ok") {
        return Ok(());
    }

    Err(MemoryError::Corrupt(format!(
        "проверка целостности не прошла: {}",
        answer.trim()
    )))
}

/// Шаги одного запуска по порядку.
fn steps_for(conn: &Connection, run_id: i64) -> Result<Vec<RunStep>, MemoryError> {
    let mut statement = conn.prepare(
        "SELECT position, tool, ok, reason, evidence FROM steps
         WHERE run_id = ?1 ORDER BY position, id",
    )?;
    let rows = statement.query_map(params![run_id], |row| {
        Ok(RunStep {
            position: row.get(0)?,
            tool: row.get(1)?,
            ok: row.get::<_, i64>(2)? != 0,
            reason: row.get(3)?,
            evidence: row.get(4)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(MemoryError::from)
}

/// Неуспешный завершённый план блокирует ту же цель до явного решения;
/// незавершённый блокирует всегда. Проверка используется и в транзакции старта.
fn blocking_plan(conn: &Connection, goal: &str) -> Result<Option<i64>, MemoryError> {
    conn.query_row(
        "SELECT r.id FROM runs r WHERE r.kind = 'plan' AND TRIM(r.subject) = TRIM(?1)
         AND (r.finished_ms IS NULL OR (r.outcome <> 'ok' AND NOT EXISTS
             (SELECT 1 FROM plan_reviews p WHERE p.run_id = r.id)))
         ORDER BY r.id DESC LIMIT 1",
        params![goal],
        |row| row.get(0),
    )
    .optional()
    .map_err(MemoryError::from)
}

fn run_by_id(conn: &Connection, id: i64) -> Result<Option<RunRecord>, MemoryError> {
    let run = conn.query_row(
        "SELECT id, kind, subject, started_ms, finished_ms, outcome, session FROM runs WHERE id = ?1",
        params![id], |row| Ok(RunRecord {
            id: row.get(0)?, kind: row.get(1)?, subject: row.get(2)?, started_ms: row.get(3)?,
            finished_ms: row.get(4)?, outcome: row.get(5)?, session: row.get(6)?, steps: Vec::new(),
        }),
    ).optional()?;
    match run {
        Some(mut run) => {
            run.steps = steps_for(conn, id)?;
            Ok(Some(run))
        }
        None => Ok(None),
    }
}

fn plan_snapshot(run: &RunRecord) -> Result<String, MemoryError> {
    let data = serde_json::to_vec(run).map_err(|error| MemoryError::Snapshot(error.to_string()))?;
    Ok(format!("{:x}", Sha256::digest(data)))
}

/// Сколько обычных завершённых запусков оставлять. Незавершённые и нерассмотренные
/// неуспешные планы не удаляются автоматически: это сняло бы блокировку повтора.
/// Поэтому общий размер базы может расти.
pub const MAX_RUNS: i64 = 1000;

/// Убрать старые запуски вместе с их шагами.
///
/// Шаги удаляются отдельно, а не каскадом: внешний ключ без `ON DELETE CASCADE`
/// оставил бы шаги без запусков — мусор, которого не видно, но который растёт.
fn prune(conn: &rusqlite::Connection, keep: i64) -> Result<usize, rusqlite::Error> {
    let removed = conn.execute(
        "DELETE FROM steps WHERE run_id IN (
           SELECT r.id FROM runs r WHERE r.finished_ms IS NOT NULL
             AND (r.kind <> 'plan' OR r.outcome = 'ok' OR EXISTS
                 (SELECT 1 FROM plan_reviews p WHERE p.run_id = r.id))
           ORDER BY r.id DESC LIMIT -1 OFFSET ?1
         )",
        params![keep],
    )?;
    conn.execute(
        "DELETE FROM runs WHERE id IN (
           SELECT r.id FROM runs r WHERE r.finished_ms IS NOT NULL
             AND (r.kind <> 'plan' OR r.outcome = 'ok' OR EXISTS
                 (SELECT 1 FROM plan_reviews p WHERE p.run_id = r.id))
           ORDER BY r.id DESC LIMIT -1 OFFSET ?1
         )",
        params![keep],
    )?;
    Ok(removed)
}

/// D-101: до переключения журнала или миграций отказываемся от неизвестной схемы.
/// SQLite и операции резервного копирования могут обрабатывать WAL: это не
/// побайтовая гарантия и не межпроцессная блокировка другого приложения.
fn check_schema_compatibility(conn: &Connection) -> Result<(), MemoryError> {
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| MemoryError::SchemaUnknown(error.to_string()))?;
    if version < 0 {
        return Err(MemoryError::SchemaUnknown(format!(
            "отрицательный номер схемы: {version}"
        )));
    }
    if version > SCHEMA_VERSION {
        return Err(MemoryError::SchemaTooNew {
            found: version,
            supported: SCHEMA_VERSION,
        });
    }
    if version == 0 {
        let objects: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| MemoryError::SchemaUnknown(error.to_string()))?;
        if objects > 0 {
            return Err(MemoryError::SchemaUnversioned);
        }
    }
    Ok(())
}

/// Миграции. `user_version` — единственный источник правды о том, что уже применено.
fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if version < 1 {
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS runs (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               kind TEXT NOT NULL,
               subject TEXT NOT NULL,
               started_ms INTEGER NOT NULL,
               finished_ms INTEGER,
               outcome TEXT NOT NULL DEFAULT 'running'
             );
             CREATE TABLE IF NOT EXISTS steps (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               run_id INTEGER NOT NULL REFERENCES runs(id),
               position INTEGER NOT NULL,
               tool TEXT NOT NULL,
               ok INTEGER NOT NULL,
               reason TEXT NOT NULL DEFAULT '',
               evidence TEXT NOT NULL DEFAULT ''
             );
             CREATE INDEX IF NOT EXISTS steps_by_run ON steps(run_id, position);
             CREATE TABLE IF NOT EXISTS facts (
               key TEXT PRIMARY KEY,
               value TEXT NOT NULL,
               updated_ms INTEGER NOT NULL
             );
             PRAGMA user_version = 1;
             COMMIT;",
        )?;
    }

    // v2 (шаг 364): у запуска появляется сессия — чтобы из дела был переход
    // к откату **именно того**, что это дело сделало, а не «всего за сегодня».
    // Откат в журнале тоже хранится по сессиям, и связать их можно только этим.
    if version < 2 {
        // Версия поднимается в той же транзакции, что и колонка: иначе падение
        // между ними повторит `ALTER`, и база не откроется вовсе.
        conn.execute_batch(
            "BEGIN;
             ALTER TABLE runs ADD COLUMN session TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 2;
             COMMIT;",
        )?;
    }

    if version < 3 {
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE plan_reviews (
               run_id INTEGER PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
               reviewed_ms INTEGER NOT NULL
             );
             PRAGMA user_version = 3;
             COMMIT;",
        )?;
    }

    Ok(())
}

/// Слова запроса: нижний регистр, без повторов, короткие отбрасываются.
/// Есть ли слово в тексте — по началу слова, а не по вхождению подстроки.
///
/// «загрузки» должно находить «загрузках», «папка» — «папок», «диск» —
/// «диска». Искать `contains` здесь значит требовать точной формы слова,
/// которой у человека в голове нет.
fn contains_word(text: &str, word: &str) -> bool {
    // Русский текст: границей слова считаем всё, что не буква и не цифра.
    text.split(|symbol: char| !symbol.is_alphanumeric())
        .any(|part| shares_stem(part, word))
}

/// Общий корень: «загрузки» и «загрузках», «папка» и «папок».
///
/// Не `starts_with` в одну сторону: слово человека и слово записи могут
/// отличаться окончанием в любую сторону. Берём общее начало длиной не меньше
/// четырёх знаков — короче начинают совпадать случайные слова.
fn shares_stem(part: &str, word: &str) -> bool {
    let part: Vec<char> = part.chars().collect();
    let word: Vec<char> = word.chars().collect();
    let common = part
        .iter()
        .zip(word.iter())
        .take_while(|(left, right)| left == right)
        .count();
    if common == part.len() && common == word.len() {
        return true;
    }
    // Общий корень не короче четырёх знаков, а хвост отличается не больше
    // чем на два: «загрузки»/«загрузках» и «диска»/«диск» — да,
    // «сеть»/«сетка» — нет. Порог — не точная морфология, а проверяемое
    // правило: его видно и его можно оспорить, в отличие от «похоже звучит».
    common >= 4 && part.len().abs_diff(word.len()) <= 2
}

/// Служебные слова: в записях их нет, и требовать их совпадения — значит
/// обнулять поиск на живом вопросе.
///
/// Список нарочно короткий: только то, что человек говорит о времени и о самом
/// действии. Добавлять сюда редкие слова опасно — тогда они перестанут
/// находиться по-настоящему.
fn is_filler(word: &str) -> bool {
    matches!(
        word,
        "что"
            | "было"
            | "был"
            | "была"
            | "были"
            | "вчера"
            | "сегодня"
            | "позавчера"
            | "про"
            | "как"
            | "где"
            | "когда"
            | "это"
            | "мне"
            | "я"
            | "он"
            | "она"
            | "ещё"
            | "еще"
            | "уже"
            | "надо"
            | "можно"
            | "делал"
            | "делали"
            | "the"
            | "a"
            | "about"
    )
}

fn words(query: &str) -> Vec<String> {
    let words: Vec<String> = query
        .to_lowercase()
        .split(|symbol: char| !symbol.is_alphanumeric())
        .filter(|word| word.chars().count() >= 2)
        .map(str::to_string)
        .collect();
    let mut unique: Vec<String> = Vec::with_capacity(words.len());
    for word in words {
        if !unique.contains(&word) {
            unique.push(word);
        }
    }
    unique
}

/// Всё, по чему запуск можно узнать: предмет, вид, шаги и их доказательства.
fn haystack(run: &RunRecord) -> String {
    let mut text = format!("{} {}", run.kind, run.subject).to_lowercase();
    for step in &run.steps {
        text.push(' ');
        text.push_str(&step.tool.to_lowercase());
        text.push(' ');
        text.push_str(&step.reason.to_lowercase());
        text.push(' ');
        text.push_str(&step.evidence.to_lowercase());
    }
    text
}

/// Пересоздать базу памяти: старую — копией рядом, новую — пустой рабочей.
///
/// Зачем это вообще нужно. Битый файл базы — единственное, что нельзя починить
/// кнопкой «скачать заново»: журнал в нём, и потерять его страшнее, чем
/// расстаться с фактами. Поэтому старая база не удаляется, а становится
/// копией в `backups/`, годность копии проверяется тем же `backup::verify`,
/// что и при старте, — и только потом на месте базы создаётся новая.
///
/// Возвращает путь копии: человеку нужно знать, куда смотреть, если он захочет
/// вернуть журнал.
pub fn rebuild(base_dir: &Path) -> Result<String, String> {
    let path = base_dir.join("memory.db");
    let copies = crate::backup::dir(base_dir);
    let stamp = format!("{}-rebuild", now_ms());
    let made = crate::backup::make(
        &path,
        &copies,
        &stamp,
        SCHEMA_VERSION as u32,
        crate::backup::KEEP,
    )
    .map_err(|error| format!("копию сделать не удалось: {error}"))?;
    // Годность копии проверяется ДО удаления оригинала: «наверное, целая» —
    // не страховка, а надежда.
    crate::backup::verify(&made.path).map_err(|error| {
        format!(
            "копия не проходит проверку ({error}); база оставлена как есть, чтобы не потерять её"
        )
    })?;
    std::fs::remove_file(&path).map_err(|error| format!("старая база не удалилась: {error}"))?;
    // Новая создаётся тем же путём, что и при обычном старте: схема, миграции
    // и проверки не должны расходиться между «первым запуском» и «ремонтом».
    Memory::open(path.clone()).map_err(|error| format!("новая база не создалась: {error}"))?;
    Ok(made.path.display().to_string())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_memory(name: &str) -> (Memory, PathBuf) {
        let dir = std::env::temp_dir().join(format!("zshelper-memory-{name}-{}", now_ms()));
        let path = dir.join("memory.db");
        let memory = Memory::open(path.clone()).expect("база открывается");
        (memory, dir)
    }

    /// D-089: незавершённый запуск не является безопасной точкой продолжения,
    /// даже при совпадении числа записанных шагов или их полном отсутствии.
    #[test]
    fn unfinished_run_requires_review_even_if_steps_were_recorded() {
        let (memory, dir) = temp_memory("checkpoint-uncertain");
        let run = memory
            .start_run_in("plan", "Разбери загрузки", "сессия")
            .unwrap();
        assert!(matches!(
            memory.checkpoint_for("Разбери загрузки", 7),
            Err(MemoryError::RecoveryUncertain)
        ));
        for position in 1..=3 {
            memory
                .add_step(run, position, "files|найти|файл", true, "", "ok")
                .unwrap();
        }
        assert!(matches!(
            memory.checkpoint_for("Разбери загрузки", 7),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert!(matches!(
            memory.checkpoint_for("Разбери загрузки", 3),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert_eq!(memory.checkpoint_for("другое дело", 7).unwrap(), None);
        memory.finish_run(run, "ok").unwrap();
        assert_eq!(memory.checkpoint_for("Разбери загрузки", 7).unwrap(), None);
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-096, шаг 188: остановленный запуск блокирует повтор до отдельного решения.
    #[test]
    fn stopped_plan_requires_explicit_review_before_new_start() {
        let (memory, dir) = temp_memory("review-stopped");
        let run = memory.start_plan_checked("цель", "сессия").unwrap();
        memory
            .add_step(run, 1, "tool", false, "ошибка", "none")
            .unwrap();
        memory.finish_run(run, "stopped").unwrap();
        assert!(matches!(
            memory.checkpoint_for(" цель ", 1),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        let review = memory.plans_needing_review("цель").unwrap();
        assert_eq!(review.len(), 1);
        assert_eq!(review[0].run.steps.len(), 1);
        memory
            .acknowledge_stopped_plan(run, &review[0].snapshot)
            .unwrap();
        assert!(matches!(
            memory.acknowledge_stopped_plan(run, &review[0].snapshot),
            Err(MemoryError::ReviewChanged)
        ));
        assert!(memory.plans_needing_review("цель").unwrap().is_empty());
        assert!(memory.checkpoint_for("цель", 1).unwrap().is_none());
        let next = memory.start_plan_checked("цель", "").unwrap();
        assert_ne!(next, run);
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-100, шаг 190: неполная, неверная или неуспешная запись не закрывается как ok.
    #[test]
    fn successful_plan_finish_requires_all_matching_recorded_steps() {
        let (memory, dir) = temp_memory("finish-plan-consistency");
        let run = memory.start_plan_checked("цель", "").unwrap();
        let expected = ["a", "b"];
        assert!(matches!(
            memory.finish_plan_checked(run, &expected),
            Err(MemoryError::PlanIncomplete)
        ));
        memory.add_step(run, 1, "a", true, "", "ok").unwrap();
        assert!(matches!(
            memory.finish_plan_checked(run, &expected),
            Err(MemoryError::PlanIncomplete)
        ));
        memory.add_step(run, 2, "wrong", true, "", "ok").unwrap();
        assert!(matches!(
            memory.finish_plan_checked(run, &expected),
            Err(MemoryError::PlanIncomplete)
        ));
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        memory
            .lock()
            .execute(
                "UPDATE steps SET tool = 'b', ok = 0 WHERE run_id = ?1 AND position = 2",
                params![run],
            )
            .unwrap();
        assert!(matches!(
            memory.finish_plan_checked(run, &expected),
            Err(MemoryError::PlanIncomplete)
        ));
        memory
            .lock()
            .execute(
                "UPDATE steps SET ok = 1, position = 3 WHERE run_id = ?1 AND position = 2",
                params![run],
            )
            .unwrap();
        assert!(matches!(
            memory.finish_plan_checked(run, &expected),
            Err(MemoryError::PlanIncomplete)
        ));
        memory
            .lock()
            .execute(
                "UPDATE steps SET position = 2 WHERE run_id = ?1 AND position = 3",
                params![run],
            )
            .unwrap();
        memory.finish_plan_checked(run, &expected).unwrap();
        let record = run_by_id(&memory.lock(), run).unwrap().unwrap();
        assert!(record.finished_ms.is_some());
        assert_eq!(record.outcome, "ok");
        assert!(memory.finish_plan_checked(run, &expected).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-100: сортировка по позиции не скрывает неправильный порядок записи и дубликаты.
    #[test]
    fn checked_success_rejects_reordered_and_duplicate_steps() {
        let (memory, dir) = temp_memory("finish-plan-order");
        let reordered = memory.start_plan_checked("порядок", "").unwrap();
        memory.add_step(reordered, 2, "b", true, "", "ok").unwrap();
        memory.add_step(reordered, 1, "a", true, "", "ok").unwrap();
        assert!(matches!(
            memory.finish_plan_checked(reordered, &["a", "b"]),
            Err(MemoryError::PlanIncomplete)
        ));
        let duplicate = memory.start_plan_checked("дубликат", "").unwrap();
        memory.add_step(duplicate, 1, "a", true, "", "ok").unwrap();
        memory.add_step(duplicate, 1, "a", true, "", "ok").unwrap();
        assert!(matches!(
            memory.finish_plan_checked(duplicate, &["a", "b"]),
            Err(MemoryError::PlanIncomplete)
        ));
        assert!(matches!(
            memory.start_plan_checked("порядок", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert!(matches!(
            memory.start_plan_checked("дубликат", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-100: отказ уборки откатывает закрытие и сохраняет блокировку.
    #[test]
    fn checked_success_finish_rolls_back_on_prune_failure() {
        let (memory, dir) = temp_memory("finish-plan-rollback");
        let run = memory.start_plan_checked("цель", "").unwrap();
        memory.add_step(run, 1, "a", true, "", "ok").unwrap();
        memory.lock().execute_batch(
            "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1001)
             INSERT INTO runs(kind,subject,started_ms,finished_ms,outcome,session)
             SELECT 'tool','завершено',1,1,'ok','' FROM n;
             CREATE TRIGGER refuse_checked_prune BEFORE DELETE ON runs BEGIN SELECT RAISE(ABORT, 'no delete'); END;"
        ).unwrap();
        assert!(memory.finish_plan_checked(run, &["a"]).is_err());
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert!(run_by_id(&memory.lock(), run)
            .unwrap()
            .unwrap()
            .finished_ms
            .is_none());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-098, шаг 189: все блокирующие записи находятся страницами без знания цели.
    #[test]
    fn review_browse_pages_include_old_blockers_and_skip_reviewed_or_ok() {
        let (memory, dir) = temp_memory("review-browse-pages");
        let first = memory.start_plan_checked("ранняя цель", "").unwrap();
        memory.finish_run(first, "stopped").unwrap();
        for i in 0..52 {
            let id = memory
                .start_run_in("plan", &format!("цель {i}"), "")
                .unwrap();
            memory.finish_run(id, "stopped").unwrap();
        }
        let done = memory.start_run_in("plan", "успех", "").unwrap();
        memory.finish_run(done, "ok").unwrap();
        let page = memory.all_plans_needing_review(None).unwrap();
        assert_eq!(page.records.len(), 50);
        assert!(page.records.iter().all(|item| item.run.id != done));
        let cursor = page.next_before.unwrap();
        let rest = memory.all_plans_needing_review(Some(cursor)).unwrap();
        assert_eq!(rest.records.len(), 3);
        assert_eq!(rest.records.last().unwrap().run.id, first);
        assert!(rest.next_before.is_none());
        let target = &rest.records[0];
        memory
            .acknowledge_stopped_plan(target.run.id, &target.snapshot)
            .unwrap();
        assert_eq!(
            memory
                .all_plans_needing_review(Some(cursor))
                .unwrap()
                .records
                .len(),
            2
        );
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-098: SQLite failure is not an empty page.
    #[test]
    fn review_browse_reports_storage_errors() {
        let (memory, dir) = temp_memory("review-browse-failure");
        memory
            .lock()
            .execute_batch("DROP TABLE plan_reviews;")
            .unwrap();
        assert!(memory.all_plans_needing_review(None).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-096: работающий запуск, устаревший снимок и чужой тип нельзя подтвердить.
    #[test]
    fn review_rejects_running_stale_and_unrelated_records() {
        let (memory, dir) = temp_memory("review-guards");
        let running = memory.start_plan_checked("цель", "").unwrap();
        let running_view = memory.plans_needing_review("цель").unwrap();
        assert!(matches!(
            memory.acknowledge_stopped_plan(running, &running_view[0].snapshot),
            Err(MemoryError::ReviewChanged)
        ));
        memory.finish_run(running, "stopped").unwrap();
        assert!(matches!(
            memory.acknowledge_stopped_plan(running, &running_view[0].snapshot),
            Err(MemoryError::ReviewChanged)
        ));
        let view = memory.plans_needing_review("цель").unwrap();
        memory
            .lock()
            .execute(
                "UPDATE runs SET outcome = 'failed' WHERE id = ?1",
                params![running],
            )
            .unwrap();
        assert!(matches!(
            memory.acknowledge_stopped_plan(running, &view[0].snapshot),
            Err(MemoryError::ReviewChanged)
        ));
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        let tool = memory.start_run("tool", "цель").unwrap();
        memory.finish_run(tool, "failed").unwrap();
        let tool_record = run_by_id(&memory.lock(), tool).unwrap().unwrap();
        assert!(matches!(
            memory.acknowledge_stopped_plan(tool, &plan_snapshot(&tool_record).unwrap()),
            Err(MemoryError::ReviewChanged)
        ));
        assert!(memory.add_step(running, 2, "tool", true, "", "").is_err());
        assert!(memory.finish_run(running, "ok").is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-096: миграция v2 не выдаёт старый остановленный план за рассмотренный.
    #[test]
    fn migration_marks_old_stopped_runs_as_unreviewed() {
        let (memory, dir) = temp_memory("review-migrate");
        let id = memory.start_run_in("plan", "цель", "").unwrap();
        memory.finish_run(id, "stopped").unwrap();
        let path = memory.path().to_path_buf();
        memory
            .lock()
            .execute_batch("DROP TABLE plan_reviews; PRAGMA user_version = 2;")
            .unwrap();
        drop(memory);
        let upgraded = Memory::open(path).unwrap();
        assert_eq!(upgraded.schema_version(), SCHEMA_VERSION);
        assert!(matches!(
            upgraded.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        let records = upgraded.plans_needing_review("цель").unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].run.id, id);
        drop(upgraded);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-096: каждая старая остановленная запись требует собственного решения.
    #[test]
    fn each_historical_stopped_record_must_be_reviewed() {
        let (memory, dir) = temp_memory("review-multiple");
        for _ in 0..2 {
            let id = memory.start_run_in("plan", "цель", "").unwrap();
            memory.finish_run(id, "stopped").unwrap();
        }
        let records = memory.plans_needing_review("цель").unwrap();
        assert_eq!(records.len(), 2);
        memory
            .acknowledge_stopped_plan(records[0].run.id, &records[0].snapshot)
            .unwrap();
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        memory
            .acknowledge_stopped_plan(records[1].run.id, &records[1].snapshot)
            .unwrap();
        assert!(memory.start_plan_checked("цель", "").is_ok());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-096: отказ вставки отметки не снимает блокировку и не маскируется.
    #[test]
    fn failed_review_write_keeps_plan_blocked() {
        let (memory, dir) = temp_memory("review-write-failure");
        let id = memory.start_plan_checked("цель", "").unwrap();
        memory.finish_run(id, "stopped").unwrap();
        let snapshot = memory
            .plans_needing_review("цель")
            .unwrap()
            .remove(0)
            .snapshot;
        memory.lock().execute_batch(
            "CREATE TRIGGER refuse_review BEFORE INSERT ON plan_reviews BEGIN SELECT RAISE(ABORT, 'no review'); END;"
        ).unwrap();
        assert!(memory.acknowledge_stopped_plan(id, &snapshot).is_err());
        assert!(matches!(
            memory.start_plan_checked("цель", ""),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert_eq!(memory.plans_needing_review("цель").unwrap().len(), 1);
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-097: уборка не удаляет нерассмотренные неуспешные планы и их шаги.
    #[test]
    fn prune_keeps_unreviewed_stopped_plan_and_removes_review_after_pruning() {
        let (memory, dir) = temp_memory("review-prune");
        let run = memory.start_plan_checked("цель", "").unwrap();
        memory
            .add_step(run, 1, "tool", false, "ошибка", "none")
            .unwrap();
        memory.finish_run(run, "stopped").unwrap();
        for _ in 0..4 {
            let tool = memory.start_run("tool", "другое").unwrap();
            memory.finish_run(tool, "ok").unwrap();
        }
        prune(&memory.lock(), 2).unwrap();
        let view = memory.plans_needing_review("цель").unwrap();
        assert_eq!(view.len(), 1);
        assert_eq!(view[0].run.steps.len(), 1);
        memory
            .acknowledge_stopped_plan(run, &view[0].snapshot)
            .unwrap();
        prune(&memory.lock(), 2).unwrap();
        assert!(run_by_id(&memory.lock(), run).unwrap().is_none());
        let reviews: i64 = memory
            .lock()
            .query_row("SELECT COUNT(*) FROM plan_reviews", [], |row| row.get(0))
            .unwrap();
        assert_eq!(reviews, 0);
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-091: проверка на стороне ядра нужна и ручному, и очередному пути.
    #[test]
    fn checked_plan_start_blocks_only_matching_unfinished_goal() {
        let (memory, dir) = temp_memory("checked-plan-start");
        let run = memory.start_plan_checked("цель", "сессия").unwrap();
        assert!(matches!(
            memory.start_plan_checked(" цель ", "другая"),
            Err(MemoryError::RecoveryUncertain)
        ));
        let other = memory.start_plan_checked("другая цель", "сессия").unwrap();
        memory.finish_run(run, "ok").unwrap();
        let next = memory.start_plan_checked("цель", "новая").unwrap();
        assert_ne!(run, next);
        memory.finish_run(other, "ok").unwrap();
        memory.finish_run(next, "ok").unwrap();
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-091: два независимых SQLite-соединения не могут оба пройти проверку.
    #[test]
    fn concurrent_checked_starts_from_two_connections_allow_only_one() {
        use std::sync::{Arc, Barrier};
        use std::time::Duration;
        let (first, dir) = temp_memory("checked-plan-concurrent");
        let second = Memory::open(first.path().to_path_buf()).unwrap();
        first.lock().busy_timeout(Duration::from_secs(5)).unwrap();
        second.lock().busy_timeout(Duration::from_secs(5)).unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let spawn = |memory: Memory| {
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                barrier.wait();
                memory.start_plan_checked("одна цель", "сессия")
            })
        };
        let a = spawn(first);
        let b = spawn(second);
        let results = [a.join().unwrap(), b.join().unwrap()];
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|result| matches!(result, Err(MemoryError::RecoveryUncertain)))
                .count(),
            1
        );
        let memory = Memory::open(dir.join("memory.db")).unwrap();
        let count: i64 = memory
            .lock()
            .query_row(
                "SELECT COUNT(*) FROM runs WHERE kind='plan' AND finished_ms IS NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-091: отказ запроса или вставки не создаёт частичную запись.
    #[test]
    fn checked_plan_start_fails_closed_when_storage_refuses_insert() {
        let (memory, dir) = temp_memory("checked-plan-insert");
        memory.lock().execute_batch("CREATE TRIGGER refuse_plan BEFORE INSERT ON runs BEGIN SELECT RAISE(ABORT, 'no insert'); END;").unwrap();
        assert!(memory.start_plan_checked("цель", "сессия").is_err());
        let count: i64 = memory
            .lock()
            .query_row("SELECT COUNT(*) FROM runs", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
        memory
            .lock()
            .execute_batch("DROP TRIGGER refuse_plan; DROP TABLE runs;")
            .unwrap();
        assert!(memory.start_plan_checked("цель", "сессия").is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-092: предел завершённых записей не стирает незаконченный запуск и шаги.
    #[test]
    fn pruning_preserves_unfinished_records_and_their_steps() {
        let (memory, dir) = temp_memory("prune-unfinished");
        let pending = memory.start_plan_checked("цель", "сессия").unwrap();
        memory.add_step(pending, 1, "test", true, "", "ok").unwrap();
        for i in 0..4 {
            let run = memory.start_run("tool", &format!("другое {i}")).unwrap();
            memory.finish_run(run, "ok").unwrap();
        }
        prune(&memory.lock(), 2).unwrap();
        let runs = memory.recent_runs(100).unwrap();
        assert_eq!(runs.len(), 3);
        assert_eq!(
            runs.iter()
                .find(|run| run.id == pending)
                .unwrap()
                .steps
                .len(),
            1
        );
        assert!(matches!(
            memory.checkpoint_for("цель", 1),
            Err(MemoryError::RecoveryUncertain)
        ));
        assert!(matches!(
            memory.start_plan_checked("цель", "сессия"),
            Err(MemoryError::RecoveryUncertain)
        ));
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-092: если удаление истории не удалось, итог и шаги не меняются наполовину.
    #[test]
    fn failed_prune_rolls_back_finish_and_preserves_pending_record() {
        let (memory, dir) = temp_memory("prune-rollback");
        let pending = memory.start_plan_checked("цель", "сессия").unwrap();
        memory.add_step(pending, 1, "test", true, "", "ok").unwrap();
        memory.lock().execute_batch(
            "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1001)
             INSERT INTO runs(kind,subject,started_ms,finished_ms,outcome,session)
             SELECT 'tool','завершено',1,1,'ok','' FROM n;
             CREATE TRIGGER refuse_prune BEFORE DELETE ON runs BEGIN SELECT RAISE(ABORT, 'no delete'); END;"
        ).unwrap();
        assert!(memory.finish_run(pending, "ok").is_err());
        let conn = memory.lock();
        let finished: Option<i64> = conn
            .query_row(
                "SELECT finished_ms FROM runs WHERE id = ?1",
                params![pending],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(finished, None);
        assert_eq!(steps_for(&conn, pending).unwrap().len(), 1);
        drop(conn);
        assert!(matches!(
            memory.start_plan_checked("цель", "сессия"),
            Err(MemoryError::RecoveryUncertain)
        ));
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-087: отсутствие запуска и ошибки SQLite — разные результаты.
    #[test]
    fn checkpoint_distinguishes_no_run_from_runs_query_failure() {
        let (memory, dir) = temp_memory("checkpoint-query-failure");
        assert_eq!(memory.checkpoint_for("цель", 2).unwrap(), None);
        memory.lock().execute_batch("DROP TABLE runs;").unwrap();
        assert!(memory.checkpoint_for("цель", 2).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-087: даже если запуск найден, повреждённые шаги не становятся None.
    #[test]
    fn checkpoint_propagates_step_query_and_decoding_failures() {
        let (memory, dir) = temp_memory("checkpoint-step-failure");
        let run = memory.start_run_in("plan", "цель", "сессия").unwrap();
        memory.add_step(run, 1, "test", true, "", "ok").unwrap();
        memory
            .lock()
            .execute(
                "UPDATE steps SET ok = 'invalid' WHERE run_id = ?1",
                params![run],
            )
            .unwrap();
        assert!(memory.checkpoint_for("цель", 2).is_err());
        memory.lock().execute_batch("DROP TABLE steps;").unwrap();
        assert!(memory.checkpoint_for("цель", 2).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-089: искусственный отказ записи запуска и результата шага не должен
    /// представляться успешной записью; незавершённый запуск требует проверки.
    #[test]
    fn plan_run_and_step_write_errors_remain_visible() {
        let (memory, dir) = temp_memory("plan-write-failures");
        memory.lock().execute_batch(
            "CREATE TRIGGER refuse_run BEFORE INSERT ON runs BEGIN SELECT RAISE(ABORT, 'no run'); END;"
        ).unwrap();
        assert!(memory.start_run_in("plan", "цель", "сессия").is_err());
        memory
            .lock()
            .execute_batch("DROP TRIGGER refuse_run;")
            .unwrap();
        let run = memory.start_run_in("plan", "цель", "сессия").unwrap();
        memory.lock().execute_batch(
            "CREATE TRIGGER refuse_step BEFORE INSERT ON steps BEGIN SELECT RAISE(ABORT, 'no step'); END;"
        ).unwrap();
        assert!(memory.add_step(run, 1, "test", true, "", "ok").is_err());
        assert!(matches!(
            memory.checkpoint_for("цель", 1),
            Err(MemoryError::RecoveryUncertain)
        ));
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Шаг 364: сессия у запуска нужна для перехода к откату.
    ///
    /// Проверяется и запись, и чтение: без чтения сессия есть в базе, но не
    /// доходит до экрана, и переход вести некуда.
    #[test]
    fn a_run_remembers_the_session_it_belonged_to() {
        let (memory, dir) = temp_memory("run-session");

        let run = memory
            .start_run_in("plan", "Уборка", "сессия-2026-11-20")
            .expect("запуск");
        memory.finish_run(run, "ok").expect("итог");

        let runs = memory.recent_runs(10).expect("чтение");
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].session, "сессия-2026-11-20");

        // Старый способ записи тоже работает: сессия просто пустая, и это
        // честно — откатывать у такого дела нечего.
        let plain = memory.start_run("tool", "без сессии").expect("запуск");
        memory.finish_run(plain, "ok").expect("итог");
        let runs = memory.recent_runs(10).expect("чтение");
        assert_eq!(runs[0].session, "");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Шаг 386: старые завершённые запуски убираются по пределу.
    /// Незавершённые записи намеренно не удаляются автоматически.
    #[test]
    fn the_oldest_runs_are_pruned_and_their_steps_go_with_them() {
        let (memory, dir) = temp_memory("prune");

        // Больше предела не создаём (это тысяча вставок), а проверяем само
        // правило на маленьком числе: та же функция, тот же SQL.
        for index in 0..6 {
            let run = memory
                .start_run("tool", &format!("дело {index}"))
                .expect("запуск");
            memory
                .add_step(run, 1, "files|создать|папку", true, "", "ok")
                .expect("шаг");
            memory.finish_run(run, "ok").expect("итог");
        }

        {
            let conn = memory.lock();
            prune(&conn, 3).expect("уборка");
        }

        let runs = memory.recent_runs(100).expect("чтение");
        assert_eq!(runs.len(), 3, "осталось три");
        assert_eq!(runs[0].subject, "дело 5", "новые остались");
        assert_eq!(runs[2].subject, "дело 3");
        // Шаги ушли вместе с запусками: без этого внешние ключи оставили бы
        // мусор, которого не видно, но который растёт.
        assert_eq!(runs[0].steps.len(), 1, "шаг нового дела на месте");
        let orphans: i64 = {
            let conn = memory.lock();
            conn.query_row(
                "SELECT COUNT(*) FROM steps WHERE run_id NOT IN (SELECT id FROM runs)",
                [],
                |row| row.get(0),
            )
            .expect("счёт")
        };
        assert_eq!(orphans, 0, "шагов без запусков не осталось");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Миграция v2 на живой базе v1: старые запуски не теряются.
    ///
    /// Без этого обновление приложения стирало бы историю — а она и есть то,
    /// ради чего память существует.
    #[test]
    fn the_session_column_is_added_without_losing_old_runs() {
        let dir = std::env::temp_dir().join(format!("zshelper-migrate-{}", now_ms()));
        // Папку создаём сами: sqlite не создаёт её, а падает «unable to open».
        std::fs::create_dir_all(&dir).expect("временная папка");
        let path = dir.join("memory.db");
        {
            // База «как в старой версии»: схема v1 и один запуск.
            let conn = rusqlite::Connection::open(&path).expect("база");
            conn.execute_batch(
                "BEGIN;
                 CREATE TABLE runs (
                   id INTEGER PRIMARY KEY AUTOINCREMENT,
                   kind TEXT NOT NULL,
                   subject TEXT NOT NULL,
                   started_ms INTEGER NOT NULL,
                   finished_ms INTEGER,
                   outcome TEXT NOT NULL DEFAULT 'running'
                 );
                 CREATE TABLE steps (
                   id INTEGER PRIMARY KEY AUTOINCREMENT,
                   run_id INTEGER NOT NULL REFERENCES runs(id),
                   position INTEGER NOT NULL,
                   tool TEXT NOT NULL,
                   ok INTEGER NOT NULL,
                   reason TEXT NOT NULL DEFAULT '',
                   evidence TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE facts (
                   key TEXT PRIMARY KEY,
                   value TEXT NOT NULL,
                   updated_ms INTEGER NOT NULL
                 );
                 INSERT INTO runs (kind, subject, started_ms, outcome)
                   VALUES ('tool', 'Старое дело', 1000, 'ok');
                 PRAGMA user_version = 1;
                 COMMIT;",
            )
            .expect("старая схема");
        }

        let memory = Memory::open(path).expect("база открывается и мигрирует");
        assert_eq!(memory.schema_version(), SCHEMA_VERSION, "схема поднята");
        let runs = memory.recent_runs(10).expect("чтение");
        assert_eq!(runs.len(), 1, "старый запуск на месте");
        assert_eq!(runs[0].subject, "Старое дело");
        assert_eq!(runs[0].session, "", "у старого запуска сессии нет");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn facts_are_read_back_and_forgotten() {
        let (memory, dir) = temp_memory("facts");

        assert!(
            memory.facts().expect("чтение").is_empty(),
            "пустая память — пустой список"
        );

        memory
            .remember("вопрос:путь", "D:\\Отчёты")
            .expect("запись");
        memory.remember("вопрос:браузер", "Chrome").expect("запись");

        let facts = memory.facts().expect("чтение фактов");
        assert_eq!(
            facts,
            vec![
                ("вопрос:браузер".to_string(), "Chrome".to_string()),
                ("вопрос:путь".to_string(), "D:\\Отчёты".to_string()),
            ],
            "факты приходят по ключу, чтобы интерфейс мог их сопоставить"
        );

        memory.forget("вопрос:путь").expect("забывание");
        assert_eq!(
            memory.fact("вопрос:путь"),
            None,
            "забытый факт не подставляется второй раз"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-034, шаг 150: ошибка SQL и ошибка одной строки не являются пустой памятью.
    #[test]
    fn facts_fail_instead_of_hiding_database_errors() {
        let (memory, dir) = temp_memory("facts-errors");
        memory.remember("good", "value").expect("запись");
        {
            let conn = memory.lock();
            conn.execute(
                "INSERT INTO facts (key, value, updated_ms) VALUES ('bad', x'ff', 0)",
                [],
            )
            .expect("испорченная строка для проверки");
        }
        assert!(
            memory.facts().is_err(),
            "битая строка не должна пропадать из списка"
        );
        {
            let conn = memory.lock();
            conn.execute("DROP TABLE facts", [])
                .expect("удалить таблицу для проверки");
        }
        assert!(
            memory.facts().is_err(),
            "ошибка запроса не должна выглядеть пустой памятью"
        );
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-035, шаг 151: чтение своих рук не прячет ошибки и уважает буквальный префикс.
    #[test]
    fn checked_prefix_read_distinguishes_errors_and_literal_prefixes() {
        let (memory, dir) = temp_memory("prefix-errors");
        memory.remember("custom_:one", "one").expect("запись");
        memory.remember("customX:other", "other").expect("запись");
        let rows = memory
            .checked_facts_with_prefix("custom_:")
            .expect("чтение");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "custom_:one");
        assert!(memory
            .checked_facts_with_prefix("none:")
            .expect("чтение")
            .is_empty());
        {
            let conn = memory.lock();
            conn.execute(
                "INSERT INTO facts (key, value, updated_ms) VALUES ('custom_:bad', x'ff', 0)",
                [],
            )
            .expect("испорченная строка для проверки");
        }
        assert!(memory.checked_facts_with_prefix("custom_:").is_err());
        {
            let conn = memory.lock();
            conn.execute("DROP TABLE facts", [])
                .expect("удалить таблицу для проверки");
        }
        assert!(memory.checked_facts_with_prefix("custom_:").is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-038, шаг 154: обе команды модели используют это проверенное чтение.
    #[test]
    fn model_context_refuses_missing_or_corrupt_memory_without_exposing_values() {
        let (memory, dir) = temp_memory("model-context-errors");
        assert!(crate::ipc::model_memory_facts(&memory)
            .expect("пустая память")
            .is_empty());
        memory
            .remember("вопрос:папка", "личное значение")
            .expect("запись");
        memory
            .remember("другое:ключ", "не контекст")
            .expect("запись");
        assert_eq!(
            crate::ipc::model_memory_facts(&memory).expect("чтение"),
            vec![("вопрос:папка".to_string(), "личное значение".to_string())]
        );
        {
            let conn = memory.lock();
            conn.execute(
                "INSERT INTO facts (key, value, updated_ms) VALUES ('вопрос:битая', x'ff', 0)",
                [],
            )
            .expect("испорченная строка");
        }
        let error =
            crate::ipc::model_memory_facts(&memory).expect_err("не принимать неполный контекст");
        assert!(error.starts_with("не удалось прочитать ответы из памяти для модели;"));
        assert!(!error.contains("личное значение"));
        {
            let conn = memory.lock();
            conn.execute("DROP TABLE facts", [])
                .expect("удалить таблицу");
        }
        assert!(crate::ipc::model_memory_facts(&memory).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// При исправной памяти ограничение размера контекста сохраняется.
    #[test]
    fn model_context_is_limited_after_checked_read() {
        let (memory, dir) = temp_memory("model-context-limit");
        for index in 0..(crate::intent::MAX_FACTS + 2) {
            memory
                .remember(&format!("вопрос:{index:04}"), "ответ")
                .expect("запись");
        }
        let facts = crate::ipc::model_memory_facts(&memory).expect("чтение");
        assert_eq!(facts.len(), crate::intent::MAX_FACTS);
        assert_eq!(facts[0].0, "вопрос:0000");
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-047, шаг 159: ошибки запросов и строк истории не становятся пустым списком.
    #[test]
    fn recent_runs_rejects_corrupt_runs_steps_and_missing_table() {
        let (memory, dir) = temp_memory("run-read-errors");
        assert!(memory.recent_runs(10).expect("пустая база").is_empty());
        let id = memory.start_run("plan", "дело").expect("запуск");
        memory
            .add_step(id, 1, "tool", true, "ok", "evidence")
            .expect("шаг");
        assert_eq!(memory.recent_runs(10).expect("записи")[0].steps.len(), 1);
        {
            let conn = memory.lock();
            conn.execute("UPDATE runs SET subject = x'ff' WHERE id = ?1", [id])
                .unwrap();
        }
        assert!(memory.recent_runs(10).is_err());
        {
            let conn = memory.lock();
            conn.execute("UPDATE runs SET subject = 'дело' WHERE id = ?1", [id])
                .unwrap();
            conn.execute("UPDATE steps SET tool = x'ff' WHERE run_id = ?1", [id])
                .unwrap();
        }
        assert!(memory.recent_runs(10).is_err());
        {
            let conn = memory.lock();
            conn.execute("DROP TABLE steps", []).unwrap();
        }
        assert!(memory.recent_runs(10).is_err());
        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// D-101, шаг 191: несовместимую базу не открываем для работы и миграции.
    #[test]
    fn newer_and_unversioned_nonempty_schemas_are_rejected_before_wal() {
        for (suffix, version) in [
            ("newer", SCHEMA_VERSION + 1),
            ("unversioned", 0),
            ("negative", -1),
        ] {
            let dir = std::env::temp_dir().join(format!("zshelper-schema-{suffix}-{}", now_ms()));
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("memory.db");
            {
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch(&format!("CREATE TABLE future_data(value TEXT); INSERT INTO future_data VALUES ('kept'); PRAGMA user_version = {version};")).unwrap();
            }
            let before = std::fs::read(&path).unwrap();
            let error = match Memory::open(path.clone()) {
                Ok(_) => panic!("unknown schema opened"),
                Err(error) => error,
            };
            if version == 0 {
                assert!(matches!(error, MemoryError::SchemaUnversioned));
            } else if version < 0 {
                assert!(matches!(error, MemoryError::SchemaUnknown(_)));
            } else {
                assert!(
                    matches!(error, MemoryError::SchemaTooNew { found, supported } if found == version && supported == SCHEMA_VERSION)
                );
            }
            assert_eq!(std::fs::read(&path).unwrap(), before);
            let conn = Connection::open(&path).unwrap();
            assert_eq!(
                conn.query_row("PRAGMA journal_mode", [], |row| row.get::<_, String>(0))
                    .unwrap(),
                "delete"
            );
            assert_eq!(
                conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
                    .unwrap(),
                version
            );
            assert_eq!(
                conn.query_row("SELECT value FROM future_data", [], |row| row
                    .get::<_, String>(0))
                    .unwrap(),
                "kept"
            );
            drop(conn);
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// D-101: sqliteX не является зарезервированным именем sqlite_ и не скрывается фильтром.
    #[test]
    fn unversioned_user_table_with_similar_prefix_is_not_empty() {
        let dir = std::env::temp_dir().join(format!("zshelper-schema-prefix-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("memory.db");
        Connection::open(&path)
            .unwrap()
            .execute("CREATE TABLE sqliteXdata(value TEXT)", [])
            .unwrap();
        assert!(matches!(
            Memory::open(path),
            Err(MemoryError::SchemaUnversioned)
        ));
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-101: несовместимость или ошибка определения схемы — не повреждение.
    #[test]
    fn unknown_schema_never_allows_automatic_replacement() {
        assert!(!MemoryError::SchemaTooNew {
            found: 4,
            supported: 3
        }
        .permits_automatic_repair());
        assert!(!MemoryError::SchemaUnversioned.permits_automatic_repair());
        assert!(!MemoryError::SchemaUnknown("read error".into()).permits_automatic_repair());
        assert!(MemoryError::Corrupt("corrupt".into()).permits_automatic_repair());
    }

    /// D-101: данные и версия в WAL учитываются; открытое соединение не заменяет межпроцессную защиту.
    #[test]
    fn newer_schema_in_wal_is_rejected() {
        let dir = std::env::temp_dir().join(format!("zshelper-schema-wal-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("memory.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(&format!("PRAGMA journal_mode=WAL; CREATE TABLE future_data(value TEXT); INSERT INTO future_data VALUES ('in wal'); PRAGMA user_version = {};", SCHEMA_VERSION + 1)).unwrap();
        assert!(matches!(
            Memory::open(path),
            Err(MemoryError::SchemaTooNew { .. })
        ));
        assert_eq!(
            conn.query_row("SELECT value FROM future_data", [], |row| row
                .get::<_, String>(0))
                .unwrap(),
            "in wal"
        );
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn schema_is_created_and_versioned() {
        let (memory, dir) = temp_memory("schema");
        assert_eq!(memory.schema_version(), SCHEMA_VERSION);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn opening_twice_does_not_duplicate_the_schema() {
        let (memory, dir) = temp_memory("idempotent");
        let path = memory.path().to_path_buf();
        drop(memory);

        let again = Memory::open(path).expect("повторное открытие");
        assert_eq!(again.schema_version(), SCHEMA_VERSION);
        assert!(again.recent_runs(10).expect("пустая база").is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn run_with_steps_is_recorded_and_read_back() {
        let (memory, dir) = temp_memory("runs");
        let run_id = memory
            .start_run("tool", "files|создать|папку")
            .expect("запуск");
        memory
            .add_step(
                run_id,
                0,
                "files|создать|папку",
                true,
                "готово",
                "path_exists",
            )
            .expect("шаг");
        memory.finish_run(run_id, "ok").expect("итог");

        let runs = memory.recent_runs(5).expect("запуски");
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].outcome, "ok");
        assert_eq!(runs[0].subject, "files|создать|папку");
        assert!(runs[0].finished_ms.is_some(), "запуск закрыт временем");
        assert_eq!(runs[0].steps.len(), 1, "шаг читается вместе с запуском");
        assert_eq!(runs[0].steps[0].tool, "files|создать|папку");
        assert!(runs[0].steps[0].ok);
        assert_eq!(runs[0].steps[0].evidence, "path_exists");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn params_are_remembered_only_when_asked() {
        let (memory, dir) = temp_memory("facts");
        assert!(memory.last_params("files|создать|папку").is_none());

        let values = BTreeMap::from([("path".to_string(), "C:\\tmp".to_string())]);
        memory
            .remember_params("files|создать|папку", &values)
            .expect("запомнено");

        let back = memory
            .last_params("files|создать|папку")
            .expect("прошлые параметры");
        assert_eq!(back["path"], "C:\\tmp");

        // Другой инструмент не видит чужих параметров.
        assert!(memory.last_params("files|удалить|в корзину").is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Три запуска: чистка загрузок, проверка диска и скачивание модели.
    fn seeded(name: &str) -> (Memory, PathBuf) {
        let (memory, dir) = temp_memory(name);

        let clean = memory
            .start_run("tool", "Уборка в Загрузках")
            .expect("запуск");
        memory
            .add_step(
                clean,
                1,
                "files|удалить|в корзину",
                true,
                "",
                "path_missing",
            )
            .expect("шаг");
        memory
            .add_step(
                clean,
                2,
                "files|проверить|дубликаты по хэшу",
                true,
                "",
                "duplicates=3",
            )
            .expect("шаг");
        memory.finish_run(clean, "ok").expect("итог");

        let disk = memory.start_run("tool", "Свободное место").expect("запуск");
        memory
            .add_step(
                disk,
                1,
                "storage-backup|проверить|свободное место",
                true,
                "",
                "free_gb=12",
            )
            .expect("шаг");
        memory.finish_run(disk, "ok").expect("итог");

        let model = memory
            .start_run("download", "qwen2.5-1.5b.gguf")
            .expect("запуск");
        memory.finish_run(model, "ok").expect("итог");

        (memory, dir)
    }

    #[test]
    fn search_finds_a_run_by_word_in_any_case() {
        let (memory, dir) = seeded("search-case");

        let found = memory.search("загрузк", 10).expect("поиск");
        assert_eq!(found.len(), 1, "нашлась уборка: {found:?}");
        assert_eq!(found[0].run.subject, "Уборка в Загрузках");
        assert_eq!(found[0].matched, vec!["загрузк".to_string()]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn two_words_narrow_the_answer_and_are_named() {
        let (memory, dir) = seeded("search-two");

        // Шаг 363: «загрузки диска» теперь находит уборку — по слову
        // «загрузки», хотя «диска» нет нигде. Прежнее правило требовало всех
        // слов и не находило живую фразу.
        let softer = memory.search("загрузки диска", 10).expect("поиск");
        assert_eq!(softer.len(), 1, "нашлось по содержательному слову");
        assert_eq!(softer[0].run.subject, "Уборка в Загрузках");

        let found = memory.search("уборка хэшу", 10).expect("поиск");
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0].matched,
            vec!["уборка".to_string(), "хэшу".to_string()]
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Шаг 363: сюда приходят с фразой, а не с запросом к базе.
    ///
    /// «то, что было вчера про диск» раньше не находило ничего: слова «что»,
    /// «было», «вчера», «про» в записях не встречаются, а требовались все.
    #[test]
    fn a_spoken_phrase_finds_a_deed_by_its_meaningful_words() {
        let (memory, dir) = seeded("search-phrase");

        let found = memory
            .search("то, что было вчера про загрузки", 10)
            .expect("поиск");
        assert_eq!(
            found.len(),
            1,
            "служебные слова не обнуляют поиск: {found:?}"
        );
        assert_eq!(found[0].run.subject, "Уборка в Загрузках");
        // Совпавшими называются все найденные слова, включая служебное «было»,
        // если оно вдруг встретилось в записи: человек должен видеть, почему
        // это нашлось.
        assert!(found[0].matched.contains(&"загрузки".to_string()));

        // А фраза целиком из служебных слов ищет по любому совпадению, а не
        // отвечает «ничего»: вопрос был, пусть и без содержательных слов.
        let vague = memory.search("что было вчера", 10).expect("поиск");
        assert!(vague.is_empty(), "в записях нет даже служебных слов");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Шаг 363: падежи не должны мешать. Человек говорит «загрузки», а в
    /// записи «загрузках»; требовать точной формы значит требовать того,
    /// чего у человека в голове нет.
    #[test]
    fn a_case_ending_does_not_break_a_match() {
        assert!(contains_word("уборка в загрузках", "загрузки"));
        assert!(contains_word("уборка в загрузках", "загрузк"));
        assert!(contains_word("отчёт по диску", "диска"));
        assert!(contains_word("модели в папке", "модель"));
    }

    /// А похожие, но разные слова — не совпадают: иначе «сеть» находила бы
    /// «сетку», и поиск врал бы тихо.
    #[test]
    fn similar_but_different_words_do_not_match() {
        assert!(!contains_word("сетка для проводов", "сеть"));
        assert!(!contains_word("дисконт в магазине", "диск"));
        // «форма» и «формально» — разные слова; различие в хвосте больше
        // падежного окончания, и находить одно по другому значит врать.
        assert!(!contains_word("формально всё верно", "форма"));
    }

    /// Содержательное совпадение важнее: оно идёт первым.
    #[test]
    fn the_most_meaningful_match_comes_first() {
        let (memory, dir) = temp_memory("search-rank");

        for subject in ["Отчёт по диску", "Про диск и память"] {
            let run = memory.start_run("tool", subject).expect("запуск");
            memory.finish_run(run, "ok").expect("итог");
        }

        // «было» служебное, «диск» — нет: оба запуска подходят по «диск»,
        // а по числу содержательных совпадений они равны, и порядок — новый
        // сверху, как и раньше.
        let found = memory.search("было диск", 10).expect("поиск");
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].run.subject, "Про диск и память");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_looks_inside_steps_not_only_subjects() {
        let (memory, dir) = seeded("search-steps");

        let found = memory.search("duplicates", 10).expect("поиск");
        assert_eq!(
            found.len(),
            1,
            "слово из доказательства шага тоже считается"
        );
        assert!(found[0].run.subject.contains("Загрузк"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_query_and_empty_memory_answer_nothing() {
        let (memory, dir) = seeded("search-empty");

        // Короче двух букв — не слово: «я» ничего не значит.
        assert!(memory.search("я", 10).expect("поиск").is_empty());
        assert!(memory.search("   ", 10).expect("поиск").is_empty());

        let (empty, empty_dir) = temp_memory("search-nothing");
        assert!(empty.search("диск", 10).expect("поиск").is_empty());

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&empty_dir);
    }

    #[test]
    fn search_returns_newest_first_and_respects_the_limit() {
        let (memory, dir) = temp_memory("search-limit");

        for subject in ["Папка А", "Папка Б", "Папка В"] {
            let run = memory.start_run("tool", subject).expect("запуск");
            memory.finish_run(run, "ok").expect("итог");
        }

        let all = memory.search("папка", 10).expect("поиск");
        assert_eq!(all.len(), 3);
        assert!(all[0].run.id > all[1].run.id, "новые сверху");
        assert_eq!(all[0].run.subject, "Папка В");

        assert_eq!(memory.search("папка", 2).expect("поиск").len(), 2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_healthy_database_passes_the_integrity_check() {
        let (memory, dir) = temp_memory("healthy");
        // Факт записан — база не пустая, проверка идёт по настоящим страницам.
        memory.remember("проверка", "значение").expect("запись");
        check_integrity(&memory.lock()).expect("целая база проходит");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_broken_file_is_named_corrupt_not_silently_opened() {
        // Файл есть, но это не база: ровно то, что остаётся после обрыва записи.
        let dir = std::env::temp_dir().join(format!("zshelper-broken-{}", now_ms()));
        std::fs::create_dir_all(&dir).expect("папка");
        let path = dir.join("memory.db");
        // Заголовок правильный, дальше — мусор: именно так выглядит файл после
        // обрыва записи. Байты только ASCII: клиппи справедливо запрещает
        // кириллицу в байтовом литерале (кодировка не видна из кода).
        let mut bytes = b"SQLite format 3\0".to_vec();
        bytes.extend(std::iter::repeat_n(0xde, 512));
        std::fs::write(&path, bytes).expect("запись");

        // `expect_err` требует `Debug` у успешного значения, а `Memory` его не
        // реализует нарочно (внутри соединение). Поэтому сравниваем явно.
        let error = match Memory::open(path) {
            Ok(_) => panic!("битая база не должна открываться как здоровая"),
            Err(error) => error,
        };
        let text = error.to_string();
        // Действие человека другое: не «проверьте путь», а «база повреждена».
        assert!(
            text.contains("повреждена")
                || text.contains("не открылась")
                || text.contains("не удалось проверить версию"),
            "{text}"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_empty_file_still_becomes_a_working_database() {
        // Пустой файл — это не повреждение: так выглядит база, созданная нулевым
        // размером при первом запуске.
        let dir = std::env::temp_dir().join(format!("zshelper-empty-{}", now_ms()));
        std::fs::create_dir_all(&dir).expect("папка");
        let path = dir.join("memory.db");
        std::fs::write(&path, b"").expect("пустой файл");

        let memory = Memory::open(path).expect("пустой файл открывается");
        memory
            .remember("ключ", "значение")
            .expect("запись работает");
        assert_eq!(memory.fact("ключ").as_deref(), Some("значение"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
