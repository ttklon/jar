//! Расписания: когда автоматизация должна сработать — и почему ровно один раз.
//!
//! Главная ошибка расписаний — не «не сработало», а «сработало дважды»: таймер
//! срабатывает при открытии, при возврате из сна и при перезапуске, и одно и то
//! же дело уходит два раза. Человек видит два письма, две отправки, два
//! перевода — и перестаёт доверять автоматизации навсегда.
//!
//! Поэтому здесь две вещи, и порознь они бесполезны:
//!
//!  * **окно запуска** — расписание «каждый день в 09:00» живёт в минуте 09:00,
//!    а не «когда таймер проснулся». Если момент пропущен (компьютер спал),
//!    решает человек: сделать или пропустить (шаг 334);
//!  * **метка «уже сработало»** — id запуска в памяти. Два тика на одной минуте
//!    дают один запуск, а не два.
//!
//! Здесь только решение «пора или нет»: оно проверяется тестами без таймеров и
//! без сна. Сам запуск дела — отдельно, в исполнителе.

use serde::{Deserialize, Serialize};

/// Когда расписание срабатывает.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Cadence {
    /// Каждый день в `минута` от полуночи (0..1439).
    Daily,
    /// Каждый час в `минута` от начала часа (0..59).
    Hourly,
}

/// Одно расписание. `id` — имя, которое человек видит; оно же ключ метки.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Schedule {
    pub id: String,
    /// Что делать — словами человека, не именем функции.
    pub what: String,
    pub cadence: Cadence,
    /// Минута внутри дня или часа: 09:00 — это 540.
    pub minute: u32,
    /// Пауза всех расписаний (отпуск). Одна кнопка — все молчат.
    pub paused: bool,
}

impl Schedule {
    /// Пора ли срабатывать сейчас.
    ///
    /// `now` — минуты с начала эпохи (UTC), как их даёт `now_minutes()`. Так же
    /// считает метка, поэтому окно и метка не расходятся.
    pub fn due_at(&self, now: u64) -> bool {
        if self.paused {
            return false;
        }
        match self.cadence {
            Cadence::Hourly => (now % 60) as u32 == self.minute % 60,
            Cadence::Daily => (now % 1440) as u32 == self.minute % 1440,
        }
    }

    /// Ключ метки: расписание плюс минута, в которую оно сработало.
    ///
    /// В ключе — именно момент, а не только имя: иначе вчерашняя метка не дала
    /// бы сработать сегодня. И именно минута, а не «сейчас»: два тика внутри
    /// одной минуты — это один запуск.
    pub fn stamp(&self, now: u64) -> String {
        format!("run:{}:{}", self.id, now)
    }
}

/// Минуты с начала эпохи — то же время, что в метке.
pub fn now_minutes() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() / 60)
        .unwrap_or(0)
}

/// Решение по времени и по памяти: запускать или нет, и почему.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Decision {
    pub run: bool,
    /// Причина всегда есть — и когда «да», и когда «нет»: молчаливый отказ
    /// неотличим от поломки.
    pub why: String,
}

/// Решает, пора ли, и не сработало ли это расписание уже в эту минуту.
///
/// `done` — проверка метки в памяти (её даёт вызывающий, чтобы функция
/// проверялась без базы). Два тика на одной минуте: первый видит «метки нет» и
/// запускает, второй видит «есть» и молчит.
pub fn decide<F>(schedule: &Schedule, now: u64, done: F) -> Decision
where
    F: Fn(&str) -> bool,
{
    if schedule.paused {
        return Decision {
            run: false,
            why: "расписания на паузе".into(),
        };
    }
    if !schedule.due_at(now) {
        return Decision {
            run: false,
            why: "не время".into(),
        };
    }
    let stamp = schedule.stamp(now);
    if done(&stamp) {
        return Decision {
            run: false,
            why: "уже сработало в эту минуту".into(),
        };
    }
    Decision {
        run: true,
        why: "пора".into(),
    }
}

/// Проверка и запуск через настоящую память.
///
/// `decide` проверяется без базы; здесь — то, чем приложение пользуется:
/// метка «уже сработало» живёт фактом в памяти и переживает перезапуск
/// (шаг 328: иначе расписание срабатывало бы заново при каждом старте).
///
/// Метки старше суток забываются: иначе факты копились бы по штуке в минуту
/// на каждое расписание. Чистка идёт здесь, а не по таймеру, — в тот момент,
/// когда метка всё равно нужна.
pub fn take(memory: &crate::memory::Memory, schedule: &Schedule, now: u64) -> Decision {
    let prefix = format!("run:{}:", schedule.id);
    // Старые метки этого расписания — вон: память помнит «сработало ли в эту
    // минуту», а не «срабатывало ли когда-нибудь».
    for (key, _) in memory.facts_with_prefix(&prefix) {
        let minute = key.rsplit(':').next().and_then(|m| m.parse::<u64>().ok());
        if minute.is_none_or(|minute| now.saturating_sub(minute) > 1440) {
            let _ = memory.forget(&key);
        }
    }
    let decision = decide(schedule, now, |stamp| memory.fact(stamp).is_some());
    if decision.run {
        // Метка пишется ДО дела, а не после: падение посреди работы не должно
        // приводить к повторному запуску в ту же минуту — иначе ошибка в деле
        // превращается в петлю повторов.
        let _ = memory.remember(&schedule.stamp(now), "запущено");
    }
    decision
}

#[cfg(test)]
mod tests {
    use super::*;

    fn daily(minute: u32) -> Schedule {
        Schedule {
            id: "утренний отчёт".into(),
            what: "собрать отчёт по почте".into(),
            cadence: Cadence::Daily,
            minute,
            paused: false,
        }
    }

    /// Шаг 330: расписание срабатывает ровно один раз, а не два за минуту.
    ///
    /// Это классическая ошибка расписаний: таймер тикает дважды — по «проснись»
    /// и по «прошла минута», — и дело уходит два раза. Метка на минуту делает
    /// второй тик пустым.
    #[test]
    fn two_ticks_in_the_same_minute_do_not_run_the_job_twice() {
        let schedule = daily(540); // 09:00
                                   // Минута 09:00 конкретного дня: 20000-е сутки с эпохи.
        let now = 20_000 * 1440 + 540;
        // Метки нет — запуск.
        let first = decide(&schedule, now, |_| false);
        assert!(first.run, "первый тик запускает");
        // Метка есть — второй тик молчит, и говорит почему.
        let second = decide(&schedule, now, |stamp| stamp == schedule.stamp(now));
        assert!(!second.run, "второй тик в ту же минуту не должен запускать");
        assert!(
            second.why.contains("уже сработало"),
            "причина названа: {}",
            second.why
        );
    }

    /// Та же ошибка через сутки: вчерашняя метка не должна глушить сегодняшний
    /// запуск. Иначе «каждый день» тихо становится «один раз навсегда».
    #[test]
    fn yesterdays_stamp_does_not_silence_today() {
        let schedule = daily(540);
        let yesterday = 20_000 * 1440 + 540;
        let today = yesterday + 1440;
        let done = |stamp: &str| stamp == schedule.stamp(yesterday);
        assert!(!decide(&schedule, yesterday, done).run, "вчера уже было");
        assert!(decide(&schedule, today, done).run, "сегодня — снова запуск");
    }

    /// Две автоматизации на одном времени — разные дела: метка одной не должна
    /// глушить другую. Ключ включает имя, а не только минуту.
    #[test]
    fn two_schedules_at_the_same_time_do_not_block_each_other() {
        let first = daily(540);
        let second = Schedule {
            id: "проверка почты".into(),
            ..first.clone()
        };
        let now = 20_000 * 1440 + 540;
        // Первое уже сработало.
        let done = |stamp: &str| stamp == first.stamp(now);
        assert!(!decide(&first, now, done).run, "первое сработало");
        assert!(
            decide(&second, now, done).run,
            "второе — другое дело, и метка первого его не касается"
        );
    }

    /// Вне минуты запуска — молчит, и это тоже названо, а не пустота.
    #[test]
    fn outside_its_minute_the_schedule_waits() {
        let schedule = daily(540);
        let now = 20_000 * 1440 + 541; // 09:01
        let decision = decide(&schedule, now, |_| false);
        assert!(!decision.run);
        assert_eq!(decision.why, "не время");
    }

    /// Пауза сильнее времени: отпуск значит «молчать», а не «молчать, пока не
    /// совпадёт минута». И причина названа словом, а не пустотой.
    #[test]
    fn a_paused_schedule_never_runs_and_says_why() {
        let schedule = Schedule {
            paused: true,
            ..daily(540)
        };
        let now = 20_000 * 1440 + 540;
        let decision = decide(&schedule, now, |_| false);
        assert!(!decision.run);
        assert!(decision.why.contains("паузе"), "причина: {}", decision.why);
    }

    /// Каждый час — своя минута внутри часа, и в сутках таких окон 24.
    #[test]
    fn hourly_matches_once_per_hour() {
        let schedule = Schedule {
            id: "напоминание".into(),
            what: "напомнить про воду".into(),
            cadence: Cadence::Hourly,
            minute: 15,
            paused: false,
        };
        let base = 20_000 * 1440;
        let hits: Vec<u64> = (0..1440u64)
            .map(|m| base + m)
            .filter(|now| schedule.due_at(*now))
            .collect();
        assert_eq!(hits.len(), 24, "ровно 24 раза в сутки, а не 25 и не 23");
    }

    /// Метка — про момент, а не про имя: она годится и как ключ в памяти,
    /// и как ответ на вопрос «а в эту минуту уже?».
    #[test]
    fn the_stamp_names_the_moment_not_only_the_job() {
        let schedule = daily(540);
        let now = 20_000 * 1440 + 540;
        assert_eq!(schedule.stamp(now), format!("run:утренний отчёт:{now}"));
        assert_ne!(schedule.stamp(now), schedule.stamp(now + 1));
    }

    /// Метка в настоящей памяти: то же расписание, та же минута, два вызова —
    /// один запуск. И память переживает «перезапуск»: новый объект `Memory` на
    /// том же файле метку видит, иначе расписание срабатывало бы при каждом
    /// старте приложения (шаг 328).
    #[test]
    fn the_stamp_lives_in_memory_and_survives_a_restart() {
        let dir = std::env::temp_dir().join(format!(
            "zshelper-schedule-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("memory.db");
        let schedule = daily(540);
        let now = 20_000 * 1440 + 540;

        let first = {
            let memory = crate::memory::Memory::open(path.clone()).unwrap();
            take(&memory, &schedule, now)
        };
        assert!(first.run, "первый запуск");

        // «Перезапуск»: другое соединение к тому же файлу.
        let memory = crate::memory::Memory::open(path.clone()).unwrap();
        let second = take(&memory, &schedule, now);
        assert!(
            !second.run,
            "после перезапуска в ту же минуту — не запускать"
        );
        assert!(second.why.contains("уже сработало"));

        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Старая метка убирается, а не копится: память помнит «в эту минуту», а
    /// не «когда-нибудь». Проверяем и то, что свежая метка остаётся.
    #[test]
    fn stale_stamps_are_forgotten_and_fresh_ones_stay() {
        let dir = std::env::temp_dir().join(format!(
            "zshelper-schedule-stale-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let memory = crate::memory::Memory::open(dir.join("memory.db")).unwrap();
        let schedule = daily(540);
        let now = 20_000 * 1440 + 540;
        memory
            .remember(&schedule.stamp(now - 5_000), "запущено")
            .unwrap();

        let decision = take(&memory, &schedule, now);
        assert!(decision.run, "старая метка не глушит сегодняшний запуск");
        assert!(
            memory.fact(&schedule.stamp(now - 5_000)).is_none(),
            "старая метка убрана"
        );
        assert!(
            memory.fact(&schedule.stamp(now)).is_some(),
            "новая метка записана"
        );

        drop(memory);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Запись через соседний временный файл: прежний файл не открывается на запись.
/// Синхронизация файла не гарантирует сохранность при отключении питания на всех ФС.
pub(crate) mod atomic_file {
    use std::io::{self, Write};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);

    struct Temp {
        path: PathBuf,
        cleanup: bool,
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            if self.cleanup {
                let _ = std::fs::remove_file(&self.path);
            }
        }
    }

    fn new_temp(path: &Path) -> io::Result<(Temp, std::fs::File)> {
        let parent = path
            .parent()
            .ok_or_else(|| io::Error::other("нет папки файла"))?;
        let name = path
            .file_name()
            .ok_or_else(|| io::Error::other("нет имени файла"))?;
        for _ in 0..128 {
            let count = NEXT.fetch_add(1, Ordering::Relaxed);
            let mut temp_name = std::ffi::OsString::from(".");
            temp_name.push(name);
            temp_name.push(format!(".{}.{}.tmp", std::process::id(), count));
            let candidate = parent.join(temp_name);
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&candidate)
            {
                Ok(file) => {
                    return Ok((
                        Temp {
                            path: candidate,
                            cleanup: true,
                        },
                        file,
                    ))
                }
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
        Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "не удалось выбрать имя временного файла",
        ))
    }

    fn save_with<W, R>(path: &Path, data: &[u8], write: W, replace: R) -> Result<(), String>
    where
        W: FnOnce(&mut std::fs::File, &[u8]) -> io::Result<()>,
        R: FnOnce(&Path, &Path) -> io::Result<()>,
    {
        let (mut temp, mut file) =
            new_temp(path).map_err(|error| format!("временный файл: {error}"))?;
        let written = write(&mut file, data).and_then(|()| file.sync_all());
        // Windows не позволяет перенести открытый файл без разрешения на удаление.
        drop(file);
        written.map_err(|error| format!("запись временного файла: {error}"))?;
        let back = std::fs::read(&temp.path)
            .map_err(|error| format!("проверка временного файла: {error}"))?;
        if back != data {
            return Err("проверка временного файла: содержимое отличается".to_string());
        }
        replace(&temp.path, path).map_err(|error| format!(
            "не удалось подтвердить замену файла: {error}; изменение могло сохраниться, перечитайте список перед повтором"
        ))?;
        temp.cleanup = false;
        // После замены уже нельзя обещать, что изменение не произошло.
        let back = std::fs::read(path).map_err(|error| format!(
            "не удалось проверить файл после замены: {error}; изменение могло сохраниться, перечитайте список перед повтором"
        ))?;
        if back != data {
            return Err("не удалось проверить файл после замены: содержимое отличается; изменение могло сохраниться, перечитайте список перед повтором".to_string());
        }
        Ok(())
    }

    pub(crate) fn save(path: &Path, data: &[u8]) -> Result<(), String> {
        save_with(
            path,
            data,
            |file, bytes| file.write_all(bytes),
            |from, to| std::fs::rename(from, to),
        )
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn directory(name: &str) -> PathBuf {
            let dir = std::env::temp_dir().join(format!(
                "zshelper-atomic-{name}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            dir
        }

        /// D-044, шаг 157: обрыв частичной записи и отказ замены сохраняют старый файл.
        #[test]
        fn interrupted_write_and_failed_replace_leave_old_content() {
            let dir = directory("failure");
            let path = dir.join("list.json");
            std::fs::write(&path, b"old").unwrap();
            let failure = save_with(
                &path,
                b"new content",
                |file, bytes| {
                    file.write_all(&bytes[..3])?;
                    Err(io::Error::other("сбой записи"))
                },
                |from, to| std::fs::rename(from, to),
            );
            assert!(failure.is_err());
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"old");
            let failure = save_with(
                &path,
                b"new content",
                |file, _| file.write_all(b"wrong"),
                |_, _| panic!("при ошибке проверки замена не должна вызываться"),
            );
            assert!(failure.is_err());
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"old");
            let failure = save_with(
                &path,
                b"new content",
                |file, bytes| file.write_all(bytes),
                |_, _| Err(io::Error::other("сбой замены")),
            );
            assert!(failure.is_err());
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"old");
            assert_eq!(
                std::fs::read_dir(&dir).unwrap().count(),
                1,
                "временный файл очищен"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn successful_write_can_create_and_replace_file() {
            let dir = directory("success");
            let path = dir.join("list.json");
            save(&path, b"first").unwrap();
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"first");
            save(&path, b"second").unwrap();
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"second");
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn failed_verification_after_replace_reports_uncertain_outcome() {
            let dir = directory("post-replace");
            let path = dir.join("list.json");
            std::fs::write(&path, b"old").unwrap();
            let error = save_with(
                &path,
                b"new",
                |file, bytes| file.write_all(bytes),
                |temp, target| {
                    std::fs::rename(temp, target)?;
                    std::fs::write(target, b"changed")
                },
            )
            .unwrap_err();
            assert!(error.starts_with("не удалось проверить файл после замены:"));
            assert!(error.contains("могло сохраниться"));
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), b"changed");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

/// Хранение расписаний: где лежит список и как он переживает перезапуск.
///
/// Список — файл рядом с журналом и логами, в `%LOCALAPPDATA%\ZShelper`. Не в
/// памяти фактов: расписание — это настройка, которую человек **видит списком**
/// и правит руками, а не то, что приложение «запомнило».
pub mod store {
    use super::{Cadence, Schedule};
    use serde::{Deserialize, Serialize};

    /// Одна запись списка — то, что видит человек и что нужно для запуска.
    #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
    pub struct Saved {
        pub id: String,
        pub what: String,
        /// `daily` или `hourly` — словами файла, а не номером варианта.
        pub cadence: String,
        /// Минута внутри дня или часа.
        pub minute: u32,
        pub paused: bool,
        /// Что делать с пропущенным запуском (компьютер спал): `catchUp`,
        /// `skip`, `ask`. Выбор — у дела, а не глобальной настройкой: человек не
        /// будет искать, почему одно правило догоняет, а другое нет.
        ///
        /// `serde(default)` — чтобы список, созданный до этого поля, читался: у
        /// него выбор ещё не сделан, и умолчание честное — «спрошу».
        #[serde(default = "default_policy")]
        pub policy: String,
    }

    fn default_policy() -> String {
        "ask".to_string()
    }

    impl Saved {
        pub fn schedule(&self) -> Schedule {
            Schedule {
                id: self.id.clone(),
                what: self.what.clone(),
                cadence: if self.cadence == "hourly" {
                    Cadence::Hourly
                } else {
                    Cadence::Daily
                },
                minute: self.minute,
                paused: self.paused,
            }
        }

        /// Когда — словами. Экран берёт это, а не собирает сам: иначе подпись в
        /// списке и то, когда оно правда срабатывает, разошлись бы.
        pub fn when(&self) -> String {
            let (hour, minute) = (self.minute / 60, self.minute % 60);
            if self.cadence == "hourly" {
                format!("каждый час в :{minute:02}")
            } else {
                format!("каждый день в {hour:02}:{minute:02}")
            }
        }
    }

    /// Файл списка.
    pub fn file() -> std::path::PathBuf {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        base.join("ZShelper").join("schedules.json")
    }

    // Внутри одного процесса чтение и изменение списка идут последовательно:
    // иначе две команды могут прочитать одну версию и затереть работу друг друга.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn load_from(path: &std::path::Path) -> Result<Vec<Saved>, String> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(format!("не удалось прочитать файл расписаний: {error}")),
        };
        serde_json::from_str::<Vec<Saved>>(&text).map_err(|error| {
            format!("файл расписаний повреждён или имеет неверный формат: {error}")
        })
    }

    /// Отсутствующий файл — новый список; другие ошибки нельзя считать пустотой.
    pub fn load() -> Result<Vec<Saved>, String> {
        let _guard = LOCK
            .lock()
            .map_err(|_| "список расписаний недоступен: перезапустите приложение".to_string())?;
        load_from(&file())
    }

    fn save_to(path: &std::path::Path, items: &[Saved]) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| format!("папка расписаний: {error}"))?;
        }
        let text = serde_json::to_string_pretty(items).map_err(|error| error.to_string())?;
        super::atomic_file::save(path, format!("{text}\n").as_bytes())
    }

    fn update_at<F>(path: &std::path::Path, change: F) -> Result<Vec<Saved>, String>
    where
        F: FnOnce(&mut Vec<Saved>) -> Result<(), String>,
    {
        let _guard = LOCK
            .lock()
            .map_err(|_| "список расписаний недоступен: перезапустите приложение".to_string())?;
        let mut items = load_from(path)?;
        change(&mut items)?;
        save_to(path, &items)?;
        Ok(items)
    }

    fn add_at(path: &std::path::Path, item: Saved) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            if items.iter().any(|have| {
                have.what == item.what && have.minute == item.minute && have.cadence == item.cadence
            }) {
                return Err(format!(
                    "такое уже есть: {} — не добавляю второй раз",
                    item.when()
                ));
            }
            items.push(item);
            Ok(())
        })
    }

    /// Добавить без повторной одинаковой записи.
    pub fn add(item: Saved) -> Result<Vec<Saved>, String> {
        add_at(&file(), item)
    }

    fn set_policy_at(path: &std::path::Path, id: &str, policy: &str) -> Result<Vec<Saved>, String> {
        if !["catchUp", "skip", "ask"].contains(&policy) {
            return Err(format!(
                "{policy}: такого выбора нет — есть catchUp, skip, ask"
            ));
        }
        update_at(path, |items| {
            let Some(found) = items.iter_mut().find(|item| item.id == id) else {
                return Err("такого расписания нет: возможно, оно уже отменено".to_string());
            };
            found.policy = policy.to_string();
            Ok(())
        })
    }

    pub fn set_policy(id: &str, policy: &str) -> Result<Vec<Saved>, String> {
        set_policy_at(&file(), id, policy)
    }

    fn set_paused_at(path: &std::path::Path, id: &str, paused: bool) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            let Some(found) = items.iter_mut().find(|item| item.id == id) else {
                return Err("такого расписания нет: возможно, оно уже отменено".to_string());
            };
            found.paused = paused;
            Ok(())
        })
    }

    pub fn set_paused(id: &str, paused: bool) -> Result<Vec<Saved>, String> {
        set_paused_at(&file(), id, paused)
    }

    fn remove_at(path: &std::path::Path, id: &str) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            items.retain(|item| item.id != id);
            Ok(())
        })
    }

    /// Отсутствие ключа — не ошибка, но сначала список должен успешно прочитаться.
    pub fn remove(id: &str) -> Result<Vec<Saved>, String> {
        remove_at(&file(), id)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn sample(id: &str) -> Saved {
            Saved {
                id: id.into(),
                what: id.into(),
                cadence: "daily".into(),
                minute: 540,
                paused: false,
                policy: "ask".into(),
            }
        }

        fn directory(name: &str) -> std::path::PathBuf {
            let dir = std::env::temp_dir().join(format!(
                "zshelper-schedule-store-{name}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            std::fs::create_dir_all(&dir).expect("папка теста");
            dir
        }

        /// D-039, шаг 155: сбой чтения не превращается в пустой список и не затирает файл.
        #[test]
        fn corrupted_schedule_file_cannot_be_overwritten_by_mutations() {
            let dir = directory("corrupt");
            let path = dir.join("schedules.json");
            let bytes = b"[{\"id\":\"old\"}, corrupted]";
            std::fs::write(&path, bytes).unwrap();
            assert!(load_from(&path).is_err());
            assert!(add_at(&path, sample("new")).is_err());
            assert!(remove_at(&path, "old").is_err());
            assert!(set_paused_at(&path, "old", true).is_err());
            assert!(set_policy_at(&path, "old", "skip").is_err());
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), bytes);
            // Путь к каталогу вместо файла — ошибка чтения, не пустой список.
            assert!(load_from(&dir).is_err());
            let _ = std::fs::remove_dir_all(&dir);
        }

        /// D-041, шаг 155: вид через IPC содержит время словами, файл не меняется.
        #[test]
        fn ipc_view_serializes_when_without_changing_storage_schema() {
            let item = sample("one");
            let stored = serde_json::to_value(&item).unwrap();
            assert!(stored.get("when").is_none());
            let views = crate::ipc::schedule_views(vec![item]);
            let view = serde_json::to_value(&views[0]).unwrap();
            assert_eq!(view["when"], "каждый день в 09:00");
            assert_eq!(view["what"], "one");
        }

        #[test]
        fn concurrent_additions_do_not_overwrite_each_other_in_one_process() {
            let dir = directory("concurrent");
            let path = std::sync::Arc::new(dir.join("schedules.json"));
            let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
            let tasks: Vec<_> = (0..8)
                .map(|index| {
                    let path = path.clone();
                    let barrier = barrier.clone();
                    std::thread::spawn(move || {
                        barrier.wait();
                        add_at(&path, sample(&format!("запись {index}"))).expect("добавить");
                    })
                })
                .collect();
            for task in tasks {
                task.join().expect("поток");
            }
            assert_eq!(load_from(&path).unwrap().len(), 8);
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn absent_file_is_empty_and_valid_mutations_remain_readable() {
            let dir = directory("empty");
            let path = dir.join("schedules.json");
            assert!(load_from(&path).unwrap().is_empty());
            add_at(&path, sample("one")).unwrap();
            assert!(add_at(&path, sample("one")).is_err());
            set_policy_at(&path, "one", "skip").unwrap();
            set_paused_at(&path, "one", true).unwrap();
            let items = load_from(&path).unwrap();
            assert_eq!(items.len(), 1);
            assert!(items[0].paused);
            assert_eq!(items[0].policy, "skip");
            remove_at(&path, "one").unwrap();
            assert!(load_from(&path).unwrap().is_empty());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

/// Правила «когда …, тогда …» — отдельный файл: это не расписание по времени, а
/// реакция на событие, и смешивать их в одном списке значило бы обещать, что
/// «когда я открою Chrome» срабатывает по часам.
pub mod when_then {
    use serde::{Deserialize, Serialize};

    /// Правило, как его видит человек. `when` — уже словами («откроется chrome»):
    /// вид триггера разбирает правило, а хранится готовая подпись плюс вид.
    #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
    pub struct Saved {
        pub id: String,
        /// Вид триггера: `time`, `app`, `file`, `said`.
        pub kind: String,
        /// Подпись условия словами.
        pub when: String,
        /// Что сделать.
        pub then: String,
        /// Опасное действие спрашивает, даже внутри правила.
        pub risky: bool,
        /// Выключенное правило не удалено — оно отложено.
        pub on: bool,
        /// Сколько раз срабатывало: числом, а не «работает».
        pub fired: u32,
    }

    pub fn file() -> std::path::PathBuf {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        base.join("ZShelper").join("when_then.json")
    }

    // Защита только внутри этого процесса: чтение и изменение одной версии файла
    // не должны пересечься и затереть соседнюю команду.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn load_from(path: &std::path::Path) -> Result<Vec<Saved>, String> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(format!("не удалось прочитать файл правил: {error}")),
        };
        serde_json::from_str::<Vec<Saved>>(&text)
            .map_err(|error| format!("файл правил повреждён или имеет неверный формат: {error}"))
    }

    pub fn load() -> Result<Vec<Saved>, String> {
        let _guard = LOCK
            .lock()
            .map_err(|_| "список правил недоступен: перезапустите приложение".to_string())?;
        load_from(&file())
    }

    fn save_to(path: &std::path::Path, items: &[Saved]) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| format!("папка правил: {error}"))?;
        }
        let text = serde_json::to_string_pretty(items).map_err(|error| error.to_string())?;
        super::atomic_file::save(path, format!("{text}\n").as_bytes())
    }

    fn update_at<F>(path: &std::path::Path, change: F) -> Result<Vec<Saved>, String>
    where
        F: FnOnce(&mut Vec<Saved>) -> Result<(), String>,
    {
        let _guard = LOCK
            .lock()
            .map_err(|_| "список правил недоступен: перезапустите приложение".to_string())?;
        let mut items = load_from(path)?;
        change(&mut items)?;
        save_to(path, &items)?;
        Ok(items)
    }

    fn add_at(path: &std::path::Path, item: Saved) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            if items
                .iter()
                .any(|have| have.when == item.when && have.then == item.then)
            {
                return Err(format!(
                    "такое правило уже есть: {} — {}",
                    item.when, item.then
                ));
            }
            items.push(item);
            Ok(())
        })
    }

    pub fn add(item: Saved) -> Result<Vec<Saved>, String> {
        add_at(&file(), item)
    }

    fn set_on_at(path: &std::path::Path, id: &str, on: bool) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            let Some(found) = items.iter_mut().find(|item| item.id == id) else {
                return Err("такого правила нет: возможно, оно уже удалено".to_string());
            };
            found.on = on;
            Ok(())
        })
    }

    pub fn set_on(id: &str, on: bool) -> Result<Vec<Saved>, String> {
        set_on_at(&file(), id, on)
    }

    fn remove_at(path: &std::path::Path, id: &str) -> Result<Vec<Saved>, String> {
        update_at(path, |items| {
            items.retain(|item| item.id != id);
            Ok(())
        })
    }

    pub fn remove(id: &str) -> Result<Vec<Saved>, String> {
        remove_at(&file(), id)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn sample(id: &str) -> Saved {
            Saved {
                id: id.into(),
                kind: "app".into(),
                when: format!("откроется {id}"),
                then: "напомни".into(),
                risky: false,
                on: true,
                fired: 0,
            }
        }

        fn directory(name: &str) -> std::path::PathBuf {
            let dir = std::env::temp_dir().join(format!(
                "zshelper-when-then-{name}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            std::fs::create_dir_all(&dir).expect("папка теста");
            dir
        }

        /// D-042, шаг 156: испорченный файл не заменяется пустым при изменении.
        #[test]
        fn corrupted_or_unreadable_file_is_not_treated_as_empty_or_overwritten() {
            let dir = directory("corrupt");
            let path = dir.join("when_then.json");
            let bytes = b"[{\"id\":\"old\"}, broken]";
            std::fs::write(&path, bytes).unwrap();
            assert!(load_from(&path).is_err());
            assert!(add_at(&path, sample("new")).is_err());
            assert!(set_on_at(&path, "old", false).is_err());
            assert!(remove_at(&path, "old").is_err());
            assert_eq!(std::fs::read(&path).unwrap().as_slice(), bytes);
            assert!(load_from(&dir).is_err());
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn absent_file_is_empty_and_mutations_preserve_other_rules() {
            let dir = directory("valid");
            let path = dir.join("when_then.json");
            assert!(load_from(&path).unwrap().is_empty());
            add_at(&path, sample("first")).unwrap();
            add_at(&path, sample("second")).unwrap();
            assert!(add_at(&path, sample("first")).is_err());
            set_on_at(&path, "first", false).unwrap();
            let rules = remove_at(&path, "second").unwrap();
            assert_eq!(rules.len(), 1);
            assert_eq!(rules[0].id, "first");
            assert!(!rules[0].on);
            assert_eq!(load_from(&path).unwrap(), rules);
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn concurrent_additions_do_not_overwrite_one_another_in_one_process() {
            let dir = directory("concurrent");
            let path = std::sync::Arc::new(dir.join("when_then.json"));
            let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
            let tasks: Vec<_> = (0..8)
                .map(|index| {
                    let path = path.clone();
                    let barrier = barrier.clone();
                    std::thread::spawn(move || {
                        barrier.wait();
                        add_at(&path, sample(&format!("программа {index}"))).expect("добавить");
                    })
                })
                .collect();
            for task in tasks {
                task.join().expect("поток");
            }
            assert_eq!(load_from(&path).unwrap().len(), 8);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
