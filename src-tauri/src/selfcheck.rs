//! Проверка из командной строки: `zshelper.exe --self-check`.
//!
//! Зачем: приёмочный прогон на настоящей Windows должен доказать, что
//! установленная программа запускается и делает простое безопасное действие.
//! Через окно этого не увидеть — окно одинаково выглядит при успехе и при белом
//! экране. Поэтому есть отдельный режим: печатает строки, возвращает код.
//!
//! Что он делает и чего не делает:
//!
//!  * читает реестр и настройки Windows, проверяет запись и SQLite во вновь
//!    созданной временной папке в каталоге приложения; сеть не вызывается;
//!    при сбое уборки сообщает ошибку;
//!  * **печатает то, что проверил, а не «ок».** Каждая строка — факт с числом:
//!    версия, реестр, память, папка данных. По такой строке видно, что именно
//!    сломалось, без чтения исходников;
//!  * **код возврата честный.** Ошибка обязательных проверок даёт единицу.
//!    Неоднозначное состояние автозапуска отдельно названо неподтверждённым.
//!
//! Режим не открывает окно и не запускает движок. При аварии может остаться
//! временная папка; проверка не доказывает работу окна или пользовательской БД.

/// Хотят ли запустившие программу режим проверки.
pub fn wants(args: impl Iterator<Item = String>) -> bool {
    args.into_iter().any(|arg| arg == "--self-check")
}

/// Выполнить проверки. Возвращает код возврата для процесса.
pub fn run() -> i32 {
    let mut failed = 0;
    failed += report("версия", || Ok(env!("CARGO_PKG_VERSION").to_string()));
    failed += report("реестр", registry_check);
    failed += report("папка данных", data_dir_check);
    failed += report("память", memory_check);
    failed += report("автозапуск", autostart_check);
    // Если номер сборки не прочитан, это ошибка, а не выдуманная версия.
    failed += report("обновление Windows", os_update_check);

    // Итог — латиницей и одной строкой. Причина не в любви к английскому:
    // приёмочный скрипт на Windows может прочитать файл в другой кодировке, и
    // тогда кириллица превратится в мусор. Вердикт не должен зависеть от
    // кодировки — по нему принимают решение.
    if failed == 0 {
        println!(
            "SELF-CHECK: ok version={} actions={}",
            env!("CARGO_PKG_VERSION"),
            crate::registry::Registry::load()
                .map(|registry| registry.len())
                .unwrap_or(0)
        );
        0
    } else {
        println!("SELF-CHECK: failed count={failed}");
        1
    }
}

/// Одна проверка: печатает `ИМЯ: значение` или `ИМЯ: ОШИБКА — почему`.
fn report(name: &str, body: impl FnOnce() -> Result<String, String>) -> i32 {
    match body() {
        Ok(value) => {
            println!("{name}: {value}");
            0
        }
        Err(reason) => {
            println!("{name}: ОШИБКА — {reason}");
            1
        }
    }
}

fn registry_check() -> Result<String, String> {
    // `RegistryError` не приводится к `String` сам — и не должен: у него своя
    // формулировка («дубль ключа …»), которая полезнее общей. Поэтому берём текст.
    let registry = crate::registry::Registry::load().map_err(|error| error.to_string())?;
    Ok(format!(
        "{} действий, {} доменов",
        registry.len(),
        registry.stats().domains
    ))
}

/// Временная папка выделяется атомарно, а не по фиксированному имени: ни один
/// файлы с прежними именами проверки не перезаписываются и не удаляются.
fn with_scratch<T>(
    base: &std::path::Path,
    work: impl FnOnce(&std::path::Path) -> Result<T, String>,
) -> Result<T, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let mut created = None;
    for _ in 0..100 {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = base.join(format!(".self-check-{}-{n}", std::process::id()));
        match std::fs::create_dir(&path) {
            Ok(()) => {
                created = Some(path);
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("не удалось создать папку проверки: {error}")),
        }
    }
    let path = created.ok_or_else(|| "не удалось выделить отдельную папку проверки".to_string())?;
    let result = work(&path);
    match std::fs::remove_dir_all(&path) {
        Ok(()) => result,
        Err(error) => match result {
            Ok(_) => Err(format!(
                "не удалось убрать папку проверки {}: {error}",
                path.display()
            )),
            Err(reason) => Err(format!(
                "{reason}; не удалось убрать папку проверки {}: {error}",
                path.display()
            )),
        },
    }
}

fn data_dir_check() -> Result<String, String> {
    let base = crate::logging::ensure_app_dir()
        .ok_or_else(|| "папка приложения недоступна".to_string())?;
    data_dir_check_at(&base)
}

fn data_dir_check_at(base: &std::path::Path) -> Result<String, String> {
    with_scratch(base, |scratch| {
        let probe = scratch.join("probe.txt");
        std::fs::write(&probe, "проверка записи")
            .map_err(|error| format!("запись не удалась: {error}"))?;
        let read = std::fs::read_to_string(&probe)
            .map_err(|error| format!("чтение не удалось: {error}"))?;
        if read != "проверка записи" {
            return Err("прочиталось не то, что записано".to_string());
        }
        Ok(base.display().to_string())
    })
}

fn memory_check() -> Result<String, String> {
    let base = crate::logging::ensure_app_dir()
        .ok_or_else(|| "папка приложения недоступна".to_string())?;
    memory_check_at(&base)
}

fn memory_check_at(base: &std::path::Path) -> Result<String, String> {
    with_scratch(base, |scratch| {
        let memory = crate::memory::Memory::open(scratch.join("probe.db"))
            .map_err(|error| format!("тестовая база не открылась: {error}"))?;
        memory
            .recent_runs(1)
            .map(|runs| {
                format!(
                    "тестовая база открылась, последних запусков видно: {}",
                    runs.len()
                )
            })
            .map_err(|error| format!("запрос не выполнился: {error}"))
    })
}

/// Сравнения с прошлой сборкой здесь нет: проверочная база временная.
fn os_update_check() -> Result<String, String> {
    let current = crate::osupdate::build_number()
        .ok_or_else(|| "номер сборки Windows не прочитался".to_string())?;
    Ok(format!(
        "сборка {current}; сравнение с прошлой сборкой не проверялось"
    ))
}

fn autostart_result(output: Result<String, String>, target: &str) -> Result<String, String> {
    let text = match output {
        Ok(text) => text,
        Err(reason) if crate::autostart::missing_entry(&reason) => {
            return Ok("не подтверждён: запись отсутствует или чтение не удалось".to_string());
        }
        Err(reason) => return Err(format!("не удалось прочитать автозапуск: {reason}")),
    };
    if crate::autostart::parse_query(&text).is_none() {
        return Err("не удалось разобрать запись автозапуска".to_string());
    }
    let status = crate::autostart::status(Ok(text), target);
    if status.enabled {
        Ok(format!("включён: {}", status.command.unwrap_or_default()))
    } else {
        Ok(format!(
            "не подтверждён для этой программы: {}",
            status.note
        ))
    }
}

fn autostart_check() -> Result<String, String> {
    let target = std::env::current_exe()
        .map(|path| path.display().to_string())
        .map_err(|error| format!("путь программы не определился: {error}"))?;
    autostart_result(
        crate::autostart::reg(&crate::autostart::query_args()),
        &target,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn test_dir() -> std::path::PathBuf {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        for _ in 0..100 {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "zshelper-selfcheck-test-{}-{n}",
                std::process::id()
            ));
            match std::fs::create_dir(&path) {
                Ok(()) => return path,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("тестовая папка: {error}"),
            }
        }
        panic!("нет свободного имени для теста");
    }

    /// D-061, шаг 171: фиксированные имена больше не трогаются.
    #[test]
    fn selfcheck_does_not_modify_existing_files_and_cleans_scratch() {
        let base = test_dir();
        let text = base.join("self-check.txt");
        let db = base.join("self-check.db");
        std::fs::write(&text, b"user text").unwrap();
        std::fs::write(&db, b"user database").unwrap();
        data_dir_check_at(&base).unwrap();
        memory_check_at(&base).unwrap();
        assert_eq!(std::fs::read(&text).unwrap(), b"user text");
        assert_eq!(std::fs::read(&db).unwrap(), b"user database");
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 2);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn scratch_preserves_existing_folder_and_reports_cleanup_failure() {
        let base = test_dir();
        let sibling = base.join("existing");
        std::fs::create_dir(&sibling).unwrap();
        std::fs::write(sibling.join("keep"), b"keep").unwrap();
        let err = with_scratch(&base, |scratch| {
            std::fs::remove_dir(scratch).unwrap();
            Err::<(), _>("работа не удалась".to_string())
        })
        .unwrap_err();
        assert!(err.contains("работа не удалась"));
        assert!(err.contains("не удалось убрать"));
        assert_eq!(std::fs::read(sibling.join("keep")).unwrap(), b"keep");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn nested_scratch_directories_do_not_interfere() {
        let base = test_dir();
        with_scratch(&base, |first| {
            std::fs::write(first.join("keep"), b"first").unwrap();
            with_scratch(&base, |second| {
                assert_ne!(first, second);
                std::fs::write(second.join("keep"), b"second").unwrap();
                Ok(())
            })?;
            assert_eq!(std::fs::read(first.join("keep")).unwrap(), b"first");
            Ok(())
        })
        .unwrap();
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 0);
        std::fs::remove_dir_all(base).unwrap();
    }

    /// D-062, шаг 171: неизвестный автозапуск не выдаётся за выключенный.
    #[test]
    fn autostart_check_keeps_uncertain_and_error_distinct() {
        let unknown = autostart_result(
            Err("ERROR: unable to find the specified registry key or value".into()),
            "app.exe",
        )
        .unwrap();
        assert!(unknown.contains("не подтверждён"));
        assert!(!unknown.contains("выключен"));
        assert!(autostart_result(Err("access denied".into()), "app.exe").is_err());
        assert!(autostart_result(Ok("unexpected output".into()), "app.exe").is_err());
        let enabled =
            autostart_result(Ok("    ZShelper    REG_SZ    app.exe".into()), "app.exe").unwrap();
        assert!(enabled.contains("включён"));
        let other =
            autostart_result(Ok("    ZShelper    REG_SZ    other.exe".into()), "app.exe").unwrap();
        assert!(other.contains("не подтверждён"));
    }

    #[test]
    fn the_check_mode_is_opted_into_explicitly() {
        // Без флага приложение обязано запускаться как обычно: режим проверки
        // не должен включаться случайно.
        assert!(!wants(std::iter::empty()));
        assert!(!wants(["start"].map(String::from).into_iter()));
        assert!(wants(["--self-check"].map(String::from).into_iter()));
        assert!(wants(["x", "--self-check"].map(String::from).into_iter()));
    }
}
