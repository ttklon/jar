//! Резервная копия базы памяти и восстановление из неё.
//!
//! Зачем: база — это единственное, что приложение помнит о человеке. Повреждение
//! файла (обрыв питания, антивирус, полный диск) без копии означает потерю всего,
//! и `Memory::open` честно скажет «повреждена», но помочь уже нечем.
//!
//! Существующая база копируется перед открытием; новая — после открытия.
//! Снимок проверяется и публикуется без замены. Уборка пропускается, если
//! порядок или целостность сомнительны, в том числе при соседних журналах;
//! папка может расти. Это не межпроцессный замок и не проверка потери питания.
//! D-102: замена открытой базы отключена; старое восстановление только в тестах.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Сколько копий держим. Пять: достаточно, чтобы откатиться на пару дней назад,
/// и мало, чтобы не превратить папку данных в свалку.
pub const KEEP: usize = 5;

/// Одна резервная копия.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copy {
    pub path: PathBuf,
    /// Размер в байтах: ноль байт — не копия, а пустышка.
    pub bytes: u64,
}

/// Куда кладём копии: рядом с базой, в подпапку `backups`.
///
/// Рядом, а не в профиле пользователя и не во временной папке: человек, который
/// хочет сохранить данные, должен найти копию там же, где базу, — без поиска.
pub fn dir(base_dir: &Path) -> PathBuf {
    base_dir.join("backups")
}

/// Имя копии из переданной метки: формат и порядок проверяются отдельно.
pub fn name(stamp: &str, version: u32) -> String {
    format!("memory-{stamp}-v{version}.db")
}

/// Список копий в обратном порядке имён, не гарантия порядка по времени.
///
/// Сортировка по имени, а не по времени файла: время файла меняется при
/// копировании и синхронизации, и порядок «какая копия новее» стал бы врать.
pub fn list(dir: &Path) -> Result<Vec<Copy>, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return match std::fs::symlink_metadata(dir) {
                Err(missing) if missing.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
                _ => Err(format!("папка копий не прочитана: {error}")),
            };
        }
        Err(error) => return Err(format!("папка копий не прочитана: {error}")),
    };
    let mut copies = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| format!("запись папки копий не прочитана: {error}"))?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "имя в папке копий не читается".to_string())?;
        if !name.starts_with("memory-") || !name.ends_with(".db") {
            continue;
        }
        let path = entry.path();
        // Не следуем по ссылкам: это может быть посторонний файл.
        let meta = std::fs::symlink_metadata(&path)
            .map_err(|error| format!("копия {name} не прочитана: {error}"))?;
        if !meta.file_type().is_file() {
            return Err(format!("копия {name} не является обычным файлом"));
        }
        // Пустые файлы показываем с ошибкой, а не скрываем как отсутствие копии.
        copies.push(Copy {
            path,
            bytes: meta.len(),
        });
    }
    copies.sort_by(|left, right| right.path.file_name().cmp(&left.path.file_name()));
    Ok(copies)
}

/// Что удалить, чтобы копий осталось не больше `keep`.
///
/// Отдельная функция, потому что решение «что стареет» должно быть проверяемым:
/// удалять по пути на диске в тесте — значит проверять удачу.
pub fn expired(copies: &[Copy], keep: usize) -> Vec<PathBuf> {
    copies
        .iter()
        .skip(keep)
        .map(|copy| copy.path.clone())
        .collect()
}

/// Итог копирования: что сделали и что сказали бы человеку.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Made {
    pub path: PathBuf,
    pub bytes: u64,
    /// Предупреждения: например, старая копия не удалилась (файл занят).
    pub notes: Vec<String>,
}

/// Снимок базы в отдельный файл — единственно правильный способ копировать.
///
/// `fs::copy` для этого не годится, и вот почему. База памяти живёт в WAL: свежие
/// записи могут лежать в `memory.db-wal`, а не в основном файле. Копия одного
/// файла тогда тихо теряет именно последние данные — то есть в точности то, ради
/// чего копия делается. `VACUUM INTO` собирает консистентный снимок с учётом WAL
/// и не требует, чтобы база была закрыта.
///
/// Путь передаётся параметром (`?1`), а не склейкой строки: путь с кавычкой не
/// должен ломать запрос.
#[cfg(test)]
fn snapshot(source: &Path, dest: &Path) -> Result<(), String> {
    let dest_text = dest
        .to_str()
        .ok_or_else(|| "путь копии не читается".to_string())?
        .to_string();

    let conn = rusqlite::Connection::open(source)
        .map_err(|error| format!("база не открылась для копирования: {error}"))?;

    // `VACUUM INTO` отказывается писать в существующий файл — а при
    // восстановлении цель как раз существует. Удаляем её явно, вместе с хвостами
    // WAL: `-wal`/`-shm` от прежней базы рядом с новой — это чужой журнал, и
    // оставлять его нельзя.
    if dest.exists() {
        std::fs::remove_file(dest).map_err(|error| format!("старый файл не убран: {error}"))?;
    }
    for suffix in ["-wal", "-shm"] {
        let stale = PathBuf::from(format!("{}{suffix}", dest_text));
        if stale.exists() {
            let _ = std::fs::remove_file(stale);
        }
    }

    conn.execute("VACUUM INTO ?1", [&dest_text])
        .map_err(|error| format!("снимок не записался: {error}"))?;
    Ok(())
}

/// Сделать копию базы.
///
/// `source` может отсутствовать — тогда копии не нужны и функция говорит это
/// прямо, а не создаёт пустой файл «на всякий случай»: пустая копия опаснее её
/// отсутствия, потому что выглядит годной.
pub fn make(
    source: &Path,
    dest_dir: &Path,
    stamp: &str,
    version: u32,
    keep: usize,
) -> Result<Made, String> {
    make_checked(source, dest_dir, stamp, version, keep, &verify)
}

static STAGING_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Удаляется только каталог, который мы сами атомарно создали.
struct StagingDir(PathBuf);
impl Drop for StagingDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn new_staging_dir(dir: &Path) -> Result<StagingDir, String> {
    for _ in 0..128 {
        let serial = STAGING_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = dir.join(format!(".snapshot-{}-{serial}", std::process::id()));
        match std::fs::create_dir(&path) {
            Ok(()) => return Ok(StagingDir(path)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("временная папка снимка не создана: {error}")),
        }
    }
    Err("не удалось выделить отдельную папку для снимка".to_string())
}

/// D-103: сначала новый снимок и проверка, затем публикация без замены, затем уборка.
fn make_checked(
    source: &Path,
    dest_dir: &Path,
    stamp: &str,
    version: u32,
    keep: usize,
    validate: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<Made, String> {
    if keep == 0 {
        return Err("нельзя оставить ноль копий".to_string());
    }
    if !source.exists() {
        return Err("копировать нечего: файла базы ещё нет".to_string());
    }
    if std::fs::metadata(source)
        .map(|meta| meta.len())
        .unwrap_or(0)
        == 0
    {
        return Err("копировать нечего: файл базы пуст".to_string());
    }
    if stamp.is_empty()
        || !stamp
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'-')
    {
        return Err("неверная метка копии".to_string());
    }
    std::fs::create_dir_all(dest_dir)
        .map_err(|error| format!("папка копий не создалась: {error}"))?;
    let path = dest_dir.join(name(stamp, version));
    no_sidecars(&path).map_err(|error| format!("снимок не опубликован: {error}"))?;
    let stage = new_staging_dir(dest_dir)?;
    let temporary = stage.0.join("snapshot.db");
    let text = temporary
        .to_str()
        .ok_or_else(|| "путь копии не читается".to_string())?;
    let conn =
        rusqlite::Connection::open_with_flags(source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| format!("база не открылась для копирования: {error}"))?;
    conn.execute("VACUUM INTO ?1", [text])
        .map_err(|error| format!("снимок не записался: {error}"))?;
    drop(conn);
    let bytes = std::fs::metadata(&temporary)
        .map_err(|error| format!("снимок не прочитан: {error}"))?
        .len();
    if bytes == 0 {
        return Err("снимок пуст — не опубликован".to_string());
    }
    validate(&temporary).map_err(|error| format!("снимок не прошёл проверку: {error}"))?;
    // hard_link не заменяет существующее имя, в отличие от rename на Unix.
    // На файловой системе без поддержки hard links безопасно отказываем.
    std::fs::hard_link(&temporary, &path).map_err(|error| {
        format!("снимок не опубликован без замены существующего файла: {error}")
    })?;
    let mut notes = Vec::new();
    if let Err(error) = rotate_checked(dest_dir, &path, stamp, keep) {
        notes.push(format!(
            "уборка старых копий не завершена: {error}. Проверьте свободное место."
        ));
    }
    Ok(Made { path, bytes, notes })
}

/// Не угадываем порядок разных форматов, повреждённых имён или часов, и не
/// удаляем копии, если каталог или хотя бы одну из них не удалось проверить.
fn rotation_stamp(file: &str) -> Option<(u8, &str)> {
    let (stamp, version) = file
        .strip_prefix("memory-")?
        .strip_suffix(".db")?
        .rsplit_once("-v")?;
    if version.is_empty() || !version.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let bytes = stamp.as_bytes();
    if bytes.len() == 12 && bytes.iter().all(u8::is_ascii_digit) {
        return Some((0, stamp));
    }
    if bytes.len() == 15
        && bytes[8] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 8 || byte.is_ascii_digit())
    {
        return Some((1, stamp));
    }
    None
}

/// D-109: журналы могут содержать данные или принадлежать другому соединению.
/// Не открываем и не удаляем файлы с соседними журналами; ошибки не скрываем.
fn no_sidecars(path: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut filename = path.as_os_str().to_os_string();
        filename.push(suffix);
        match std::fs::symlink_metadata(PathBuf::from(filename)) {
            Ok(_) => return Err("рядом с копией остался SQLite-журнал".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("не удалось проверить соседний журнал: {error}")),
        }
    }
    Ok(())
}

fn rotate_checked(dir: &Path, current: &Path, stamp: &str, keep: usize) -> Result<(), String> {
    let current_name = current
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("имя не читается")?;
    let (kind, _) = rotation_stamp(current_name).ok_or("неизвестный формат даты")?;
    let mut candidates = Vec::new();
    let entries = std::fs::read_dir(dir).map_err(|error| error.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "имя файла не читается")?;
        if !name.starts_with("memory-") || !name.ends_with(".db") {
            continue;
        }
        let path = entry.path();
        if path == current {
            continue;
        }
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_file()
        {
            return Err("копия не является обычным файлом".into());
        }
        let (other_kind, other_stamp) =
            rotation_stamp(&name).ok_or("неизвестный формат имени копии")?;
        if other_kind != kind || other_stamp >= stamp {
            return Err("время копий нельзя надёжно упорядочить".into());
        }
        if entry.metadata().map_err(|error| error.to_string())?.len() == 0 {
            return Err("старая копия пуста".into());
        }
        no_sidecars(&path)?;
        candidates.push((name, path));
    }
    // Проверяем весь каталог перед удалением и не убираем файлы с журналами,
    // возникшими при чтении SQLite. Это не межпроцессная блокировка.
    for (_, path) in &candidates {
        verify(path).map_err(|_| "одну из старых копий не удалось проверить")?;
        no_sidecars(path)?;
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old) in candidates.into_iter().skip(keep - 1) {
        no_sidecars(&old)?;
        std::fs::remove_file(&old).map_err(|error| format!("{}: {error}", old.display()))?;
    }
    Ok(())
}

/// Проверить, что копия — действительно база, а не файл с расширением `.db`.
///
/// Открываем копию и читаем `quick_check`; любая ошибка значит «не годится».
/// Отдельная функция, потому что «файл есть» и «файл годен» — разные утверждения,
/// и путать их в отчёте было бы обманом.
pub fn verify(path: &Path) -> Result<(), String> {
    let conn =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| format!("копия не открылась: {error}"))?;

    // Ошибка чтения — это тоже «не открылась», а не отдельная загадка: файл с
    // расширением `.db` может открыться как соединение и упасть на первом запросе.
    let answer: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|error| format!("копия не открылась: {error}"))?;

    if answer.trim().eq_ignore_ascii_case("ok") {
        Ok(())
    } else {
        Err(format!("копия повреждена: {}", answer.trim()))
    }
}

/// Копия для показа человеку: путь, размер, годна ли и когда сделана.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Listed {
    /// Имя файла — то, что передаётся обратно в `restore`. Полный путь наружу не
    /// нужен: интерфейсу нечего с ним делать, а лишний путь в ответе — лишняя утечка.
    pub file: String,
    pub bytes: u64,
    /// Пройдена ли ограниченная проверка структуры; восстановление не подтверждено.
    pub usable: bool,
    /// Почему не годится. Пусто, если годится.
    pub problem: String,
}

/// Собрать список для человека, проверив каждую копию.
pub fn listed(dir: &Path) -> Result<Vec<Listed>, String> {
    list(dir)?
        .into_iter()
        .map(|copy| {
            let file = copy
                .path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| "имя копии не читается".to_string())?
                .to_string();
            let result = if copy.bytes == 0 {
                Err("файл копии пуст — пригодность не подтверждена".to_string())
            } else {
                no_sidecars(&copy.path)
                    .and_then(|_| verify(&copy.path))
                    .and_then(|_| no_sidecars(&copy.path))
            };
            Ok(match result {
                Ok(()) => Listed {
                    file,
                    bytes: copy.bytes,
                    usable: true,
                    problem: String::new(),
                },
                Err(problem) => Listed {
                    file,
                    bytes: copy.bytes,
                    usable: false,
                    problem,
                },
            })
        })
        .collect()
}

/// Итог восстановления: что вернули и куда ушла прежняя база.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Restored {
    pub file: String,
    /// Куда сохранена база, которая была до восстановления. `None` — её не было.
    pub previous: Option<String>,
    pub bytes: u64,
}

/// Байты по-человечески: «940 МБ», «1.17 ГБ».
///
/// В интерфейсе это делает `weightWords`, а здесь нужен свой: сообщение о
/// восстановлении приходит из ядра строкой, и число в нём должно быть тем же,
/// что человек увидит в списке копий. Считать надо так же, как он читает:
/// мегабайт — это 1024², и «1200 МБ» не должно превращаться в «1.20 ГБ»,
/// если на самом деле 1.17.
#[cfg(test)]
fn human_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} байт");
    }
    let kb = bytes as f64 / 1024.0;
    if kb < 1024.0 {
        return format!("{} КБ", kb.round() as u64);
    }
    let mb = kb / 1024.0;
    if mb < 1024.0 {
        return format!("{} МБ", mb.round() as u64);
    }
    format!("{:.2} ГБ", mb / 1024.0)
}

/// Первая по порядку имени копия, прошедшая ограниченную проверку структуры.
///
/// Зачем отдельно от `listed`: `listed` — для экрана, где человек сам выбирает и
/// видит и битые. А здесь ответ нужен в момент беды: «база повреждена, вот чем
/// помочь». Перебирать список в интерфейсе значило бы, что экран с ошибкой
/// зависит от ещё не загруженного списка — и в худший момент окажется пустым.
///
/// `None` — подходящая копия не найдена; ошибка чтения возвращается отдельно.
pub fn best_usable(dir: &Path) -> Result<Option<Listed>, String> {
    Ok(listed(dir)?.into_iter().find(|copy| copy.usable))
}

/// Вернуть базу из копии.
///
/// Порядок важен и не косметичен:
///
/// 1. **проверяем копию** — восстанавливать битую значит разрушить рабочую базу
///    ради ничего;
/// 2. **откладываем текущую** в `backups/` под именем `replace-…` — иначе у
///    человека нет пути назад, и «откат» становится односторонним;
/// 3. **копируем поверх.** Не `rename`: `rename` снёс бы копию, и вторая попытка
///    уже не сработала бы.
///
/// `file` — имя в папке копий, а не произвольный путь: иначе команда стала бы
/// способом записать любой файл куда угодно.
// D-102: историческая реализация доступна только тестам, не приложению.
#[cfg(test)]
fn restore(base_dir: &Path, file: &str) -> Result<Restored, String> {
    // Только имя: ни разделителей, ни `..`, ни абсолютных путей.
    if file.contains('/') || file.contains('\\') || file.contains("..") || file.is_empty() {
        return Err("восстановление принимает имя файла копии, а не путь".to_string());
    }

    let dir = dir(base_dir);
    let source = dir.join(file);
    if !source.exists() {
        return Err(format!("такой копии нет: {file}"));
    }

    verify(&source)?;

    let target = base_dir.join("memory.db");
    let previous = if target.exists() {
        let aside = dir.join(format!("replace-{file}"));
        // Откладываем прежнюю базу снимком, а не копией файла: у неё может быть
        // свой `-wal`, и без него откат потерял бы свежие записи.
        //
        // Но снимок с битой базы не снимается — а битая база это и есть самый
        // частый повод для восстановления. Требовать здесь годности значило бы
        // отказывать ровно в том случае, ради которого команда существует.
        // Поэтому: снимок, а не вышло — хотя бы побайтовая копия. Мусор, но
        // мусор сохранённый: его можно отдать в разбор, и он не уничтожен молча.
        if snapshot(&target, &aside).is_err() {
            std::fs::copy(&target, &aside)
                .map_err(|error| format!("прежняя база не отложена: {error}"))?;
        }
        // Имя отложенной базы нужно человеку, чтобы её найти. Если имя не
        // читается как UTF-8, откат всё равно сделан — говорим хотя бы «рядом».
        Some(
            aside
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "replace-…".to_string()),
        )
    } else {
        None
    };

    snapshot(&source, &target)?;

    // После замены проверяем результат: «скопировали» и «открывается» — разные
    // утверждения, и человеку нужно второе.
    verify(&target)?;

    let bytes = std::fs::metadata(&target)
        .map(|meta| meta.len())
        .unwrap_or(0);
    Ok(Restored {
        file: file.to_string(),
        previous,
        bytes,
    })
}

#[cfg(test)]
mod human_tests {
    use super::*;

    /// Числа считаются так же, как их читает человек: мегабайт — 1024²,
    /// и 1.17 ГБ не превращается в «1.20». Ровно эта ошибка была в тесте
    /// веса моделей: ожидание писали «на глаз», код считал точно.
    #[test]
    fn bytes_read_the_same_way_the_interface_reads_them() {
        assert_eq!(human_bytes(0), "0 байт");
        assert_eq!(human_bytes(999), "999 байт");
        assert_eq!(human_bytes(1024), "1 КБ");
        assert_eq!(human_bytes(1024 * 1024), "1 МБ");
        // 986048768 / 1024² = 940.4 → 940 МБ: та же модель, что в списке.
        assert_eq!(human_bytes(986048768), "940 МБ");
        // 1258291200 = 1200 МиБ = 1.17 ГиБ, а не 1.20.
        assert_eq!(human_bytes(1258291200), "1.17 ГБ");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("zshelper-backup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("папка");
        dir
    }

    /// Настоящая база, а не пустышка: копия должна проходить проверку.
    fn database(dir: &Path) -> PathBuf {
        let path = dir.join("memory.db");
        let conn = rusqlite::Connection::open(&path).expect("база");
        conn.execute_batch("CREATE TABLE t (x TEXT); INSERT INTO t VALUES ('ok');")
            .expect("схема");
        path
    }

    #[test]
    fn a_copy_of_a_real_database_passes_the_check() {
        let dir = temp("real");
        let db = database(&dir);
        let made = make(&db, &dir.join("backups"), "20261121-120000", 1, KEEP).expect("копия");

        assert!(made.bytes > 0);
        assert!(made.path.exists());
        // Копия не просто «есть»: её можно открыть и проверить.
        verify(&made.path).expect("копия годна");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn copying_nothing_is_said_plainly_instead_of_making_an_empty_file() {
        let dir = temp("nothing");
        let error = make(&dir.join("нет.db"), &dir.join("backups"), "x", 1, KEEP)
            .expect_err("копировать нечего");
        assert!(error.contains("нечего"), "{error}");
        // И пустого файла не осталось: пустая копия выглядит годной.
        assert!(!dir.join("backups").join(name("x", 1)).exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_empty_file_is_not_accepted_as_a_copy() {
        let dir = temp("empty");
        let db = dir.join("memory.db");
        std::fs::write(&db, b"").expect("пустой");
        let error = make(&db, &dir.join("backups"), "x", 1, KEEP).expect_err("пусто");
        assert!(error.contains("пуст"), "{error}");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-103, шаг 193: совпадение имени не заменяет копию, даже если новый снимок хорош.
    #[test]
    fn same_name_never_replaces_existing_backup_or_sidecar() {
        let dir = temp("collision");
        let db = database(&dir);
        let backups = dir.join("backups");
        let first = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
        let before = std::fs::read(&first.path).unwrap();
        assert!(make(&db, &backups, "000000000101", 1, KEEP).is_err());
        assert_eq!(std::fs::read(&first.path).unwrap(), before);
        verify(&first.path).unwrap();
        let journal = backups.join(format!("{}-wal", name("000000000102", 1)));
        std::fs::write(&journal, b"retained").unwrap();
        assert!(make(&db, &backups, "000000000102", 1, KEEP).is_err());
        assert_eq!(std::fs::read(journal).unwrap(), b"retained");
        assert!(!backups.join(name("000000000102", 1)).exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-103: проверка отказала — предыдущие копии не удаляются, новая не видна в списке.
    #[test]
    fn failed_snapshot_check_preserves_all_previous_copies() {
        let dir = temp("failed-validation");
        let db = database(&dir);
        let backups = dir.join("backups");
        let first = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
        let before = std::fs::read(&first.path).unwrap();
        let failed = make_checked(&db, &backups, "000000000102", 1, 1, &|_| {
            Err("test failure".into())
        });
        assert!(failed.is_err());
        assert_eq!(std::fs::read(first.path).unwrap(), before);
        assert!(!backups.join(name("000000000102", 1)).exists());
        assert_eq!(list(&backups).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-103: испорченный источник не удаляет снимок, совпадающий по имени.
    #[test]
    fn bad_source_does_not_destroy_existing_snapshot() {
        let dir = temp("failed-source");
        let db = database(&dir);
        let backups = dir.join("backups");
        let first = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
        let before = std::fs::read(&first.path).unwrap();
        std::fs::write(&db, b"invalid sqlite").unwrap();
        assert!(make(&db, &backups, "000000000101", 1, 1).is_err());
        assert_eq!(std::fs::read(first.path).unwrap(), before);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-103: непонятный порядок или битая копия останавливают уборку, но не скрывают снимок.
    #[test]
    fn uncertain_rotation_keeps_old_files_and_warns() {
        let dir = temp("rotation-uncertain");
        let db = database(&dir);
        let backups = dir.join("backups");
        let old = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
        let later_name = make(&db, &backups, "000000000100", 1, 1).unwrap();
        assert!(old.path.exists());
        assert!(later_name.path.exists());
        assert!(!later_name.notes.is_empty());
        std::fs::write(backups.join(name("000000000099", 1)), b"bad backup").unwrap();
        let next = make(&db, &backups, "000000000102", 1, 1).unwrap();
        assert_eq!(list(&backups).unwrap().len(), 4);
        assert!(!next.notes.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-109, шаг 198: журналы не открываются и не удаляются при уборке.
    #[test]
    fn old_sidecars_stop_rotation_and_are_shown_as_uncertain() {
        for (index, suffix) in ["-wal", "-shm", "-journal"].into_iter().enumerate() {
            let dir = temp(&format!("sidecar-{index}"));
            let db = database(&dir);
            let backups = dir.join("backups");
            let old = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
            let before = std::fs::read(&old.path).unwrap();
            let mut journal_name = old.path.as_os_str().to_os_string();
            journal_name.push(suffix);
            let journal = PathBuf::from(journal_name);
            std::fs::write(&journal, b"keep journal").unwrap();
            let next = make(&db, &backups, "000000000102", 1, 1).unwrap();
            assert!(!next.notes.is_empty());
            assert_eq!(std::fs::read(&old.path).unwrap(), before);
            assert_eq!(std::fs::read(&journal).unwrap(), b"keep journal");
            let row = listed(&backups)
                .unwrap()
                .into_iter()
                .find(|row| row.file == name("000000000101", 1))
                .unwrap();
            assert!(!row.usable);
            assert!(row.problem.contains("журнал"));
            assert_eq!(std::fs::read(&journal).unwrap(), b"keep journal");
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// D-109: реальный незакрытый WAL сохраняется вместе с основной копией.
    #[test]
    fn live_wal_backup_is_not_rotated() {
        let dir = temp("live-wal-sidecar");
        let db = database(&dir);
        let backups = dir.join("backups");
        let old = make(&db, &backups, "000000000101", 1, KEEP).unwrap();
        let connection = rusqlite::Connection::open(&old.path).unwrap();
        connection
            .execute_batch("PRAGMA journal_mode=WAL; INSERT INTO t VALUES ('wal only');")
            .unwrap();
        let mut journal_name = old.path.as_os_str().to_os_string();
        journal_name.push("-wal");
        let journal = PathBuf::from(journal_name);
        let wal_before = std::fs::read(&journal).unwrap();
        let db_before = std::fs::read(&old.path).unwrap();
        assert!(!wal_before.is_empty());
        let next = make(&db, &backups, "000000000102", 1, 1).unwrap();
        assert!(!next.notes.is_empty());
        assert_eq!(std::fs::read(&old.path).unwrap(), db_before);
        assert_eq!(std::fs::read(&journal).unwrap(), wal_before);
        let row = listed(&backups)
            .unwrap()
            .into_iter()
            .find(|row| row.file == name("000000000101", 1))
            .unwrap();
        assert!(!row.usable);
        assert_eq!(std::fs::read(&journal).unwrap(), wal_before);
        drop(connection);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-110, шаг 198: ошибка списка и пустая копия не притворяются отсутствием.
    #[test]
    fn listing_errors_and_empty_files_are_not_hidden() {
        let dir = temp("list-error");
        let file = dir.join("not-a-directory");
        std::fs::write(&file, b"x").unwrap();
        assert!(list(&file).is_err());
        assert!(listed(&file).is_err());
        assert!(best_usable(&file).is_err());
        let missing = dir.join("missing");
        assert!(listed(&missing).unwrap().is_empty());
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).unwrap();
        let nonfile = backups.join(name("000000000100", 1));
        std::fs::create_dir(&nonfile).unwrap();
        assert!(listed(&backups).is_err());
        std::fs::remove_dir(&nonfile).unwrap();
        let empty = backups.join(name("000000000101", 1));
        std::fs::write(&empty, b"").unwrap();
        let rows = listed(&backups).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].bytes, 0);
        assert!(!rows[0].usable);
        assert!(rows[0].problem.contains("пуст"));
        let db = database(&dir);
        let next = make(&db, &backups, "000000000102", 1, 1).unwrap();
        assert!(!next.notes.is_empty());
        assert!(empty.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// D-103: параллельные публикации одного имени не перезаписывают друг друга.
    #[test]
    fn racing_publications_choose_one_without_overwrite() {
        let dir = temp("race");
        let db = database(&dir);
        let backups = dir.join("backups");
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let threads: Vec<_> = (0..2)
            .map(|_| {
                let db = db.clone();
                let backups = backups.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    make(&db, &backups, "000000000101", 1, KEEP)
                })
            })
            .collect();
        let results: Vec<_> = threads
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect();
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(list(&backups).unwrap().len(), 1);
        verify(&backups.join(name("000000000101", 1))).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn old_copies_are_removed_and_the_newest_are_kept() {
        let dir = temp("rotate");
        let db = database(&dir);
        let backups = dir.join("backups");

        for index in 1..=7 {
            make(
                &db,
                &backups,
                &format!("2026112{index}-120000"),
                index,
                KEEP,
            )
            .expect("копия");
        }

        let left = list(&backups).unwrap();
        assert_eq!(left.len(), KEEP, "должно остаться ровно {KEEP}");
        // Остались самые новые: имя V7 — последняя.
        assert!(
            left[0].path.to_string_lossy().contains("-v7"),
            "{:?}",
            left[0].path
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn newest_first_even_when_file_time_says_otherwise() {
        // Порядок по имени, а не по времени файла: синхронизация и копирование
        // меняют время, и «какая копия новее» стало бы врать.
        let dir = temp("order");
        std::fs::create_dir_all(&dir).expect("папка");
        std::fs::write(dir.join(name("20260101-000000", 1)), b"x").expect("старая");
        std::fs::write(dir.join(name("20261231-000000", 1)), b"x").expect("новая");

        let copies = list(&dir).unwrap();
        assert!(copies[0].path.to_string_lossy().contains("20261231"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_broken_file_is_not_called_a_good_copy() {
        let dir = temp("broken");
        let path = dir.join(name("20261121-120000", 1));
        let mut bytes = b"SQLite format 3\0".to_vec();
        bytes.extend(std::iter::repeat_n(0xde, 512));
        std::fs::write(&path, bytes).expect("мусор");

        let error = verify(&path).expect_err("это не база");
        assert!(
            error.contains("повреждена") || error.contains("не открылась"),
            "{error}"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn write_ahead_log_records_reach_the_copy() {
        // Это и есть причина, по которой копия делается снимком, а не копией файла.
        // Запись лежит в `-wal`, в основном файле её нет — и копия одного файла
        // потеряла бы ровно то, что человек ввёл последним.
        let dir = temp("wal");
        let db = dir.join("memory.db");
        let conn = rusqlite::Connection::open(&db).expect("база");
        conn.execute_batch("PRAGMA journal_mode = WAL; CREATE TABLE t (x TEXT);")
            .expect("схема");
        conn.execute("INSERT INTO t VALUES ('свежая запись')", [])
            .expect("запись");
        // Соединение намеренно не закрываем: так выглядит живая работа.

        let backups = dir.join("backups");
        let made = make(&db, &backups, "20261121-120000", 1, KEEP).expect("копия");
        verify(&made.path).expect("копия годна");

        let copy = rusqlite::Connection::open(&made.path).expect("копия открылась");
        let value: String = copy
            .query_row("SELECT x FROM t LIMIT 1", [], |row| row.get(0))
            .expect("запись в копии");
        assert_eq!(value, "свежая запись");

        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_snapshot_can_replace_a_file_that_already_exists() {
        // Восстановление всегда пишет поверх существующей базы, а `VACUUM INTO`
        // в существующий файл писать отказывается. Без явного удаления команда
        // «вернуть память» не работала бы никогда.
        let dir = temp("overwrite");
        let db = database(&dir);
        let backups = dir.join("backups");
        make(&db, &backups, "20261121-120000", 1, KEEP).expect("копия");

        // Поверх той же цели второй раз, и рядом чужой журнал.
        std::fs::write(dir.join("memory.db-wal"), b"stale").expect("журнал");
        let made = make(&db, &backups, "20261121-130000", 1, KEEP).expect("вторая копия");
        verify(&made.path).expect("годна");

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_broken_current_database_is_put_aside_not_refused() {
        // Самая частая причина восстановления — битая текущая база. Требовать
        // снимок с неё значило бы отказывать ровно в том случае, ради которого
        // команда существует.
        let dir = temp("brokenaway");
        let db = database(&dir);
        let backups = dir.join("backups");
        let made = make(&db, &backups, "20261121-120000", 1, KEEP).expect("копия");
        std::fs::write(&db, b"garbage").expect("порча");

        let file = made
            .path
            .file_name()
            .expect("имя")
            .to_string_lossy()
            .to_string();
        let done = restore(&dir, &file).expect("восстановлено");
        // Прежний мусор сохранён, а не уничтожен: его можно показать в разбор.
        let aside = done.previous.expect("отложена");
        assert!(backups.join(aside).exists());
        verify(&dir.join("memory.db")).expect("рабочая база на месте");

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn expired_says_what_to_delete_without_touching_the_disk() {
        let copies: Vec<Copy> = (0..7)
            .map(|index| Copy {
                path: PathBuf::from(format!("memory-{index}.db")),
                bytes: 10,
            })
            .collect();

        let doomed = expired(&copies, 5);
        assert_eq!(doomed.len(), 2);
        // Стареют последние в списке (он уже отсортирован: новые первыми).
        assert_eq!(doomed[0], PathBuf::from("memory-5.db"));
    }

    #[test]
    fn restore_brings_back_a_good_copy_and_keeps_the_old_database() {
        let dir = temp("restore");
        let db = database(&dir);
        let backups = dir.join("backups");
        let made = make(&db, &backups, "20261121-120000", 1, KEEP).expect("копия");

        // Портим текущую базу: теперь восстановление — единственный путь.
        std::fs::write(&db, b"garbage").expect("порча");
        let file = made
            .path
            .file_name()
            .expect("имя")
            .to_string_lossy()
            .to_string();

        let done = restore(&dir, &file).expect("восстановлено");
        assert!(done.bytes > 0);
        // Прежняя (битая) база отложена — иначе назад дороги нет.
        assert!(done.previous.is_some());
        verify(&dir.join("memory.db")).expect("база снова открывается");

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn restore_refuses_a_path_instead_of_a_name() {
        let dir = temp("path");
        std::fs::create_dir_all(dir.join("backups")).expect("папка");

        for bad in ["../memory.db", "C:\\Windows\\x.db", "sub/dir.db", ""] {
            let error = restore(&dir, bad).expect_err("путь не принимается");
            assert!(error.contains("имя"), "{bad}: {error}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn restore_does_not_replace_a_working_database_with_a_broken_copy() {
        let dir = temp("noreplace");
        let db = database(&dir);
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("папка");

        let broken = backups.join(name("20261121-120000", 1));
        let mut bytes = b"SQLite format 3\0".to_vec();
        bytes.extend(std::iter::repeat_n(0xde, 512));
        std::fs::write(&broken, bytes).expect("мусор");

        let error = restore(&dir, &name("20261121-120000", 1)).expect_err("битая копия");
        assert!(
            error.contains("повреждена") || error.contains("не открылась"),
            "{error}"
        );

        // Рабочая база не тронута: отказ не должен ничего ломать.
        verify(&db).expect("рабочая база цела");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_list_says_which_copies_are_actually_usable() {
        let dir = temp("listed");
        let db = database(&dir);
        let backups = dir.join("backups");
        make(&db, &backups, "20261121-120000", 1, KEEP).expect("годная");

        let broken = backups.join(name("20261121-130000", 2));
        std::fs::write(&broken, b"not a database").expect("мусор");

        let rows = listed(&backups).unwrap();
        assert_eq!(rows.len(), 2);
        let good = rows
            .iter()
            .find(|row| row.file.contains("-v1"))
            .expect("годная");
        let bad = rows
            .iter()
            .find(|row| row.file.contains("-v2"))
            .expect("битая");
        assert!(good.usable);
        assert!(!bad.usable);
        // Причина названа, а не «ошибка».
        assert!(!bad.problem.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_newest_usable_copy_is_the_one_offered_after_a_crash() {
        let dir = temp("best");
        let backups = dir.join("backups");
        let db = database(&dir);
        // Старая годная копия и новая, но битая: «новые первыми» без проверки
        // предложило бы человеку ровно ту, из которой не восстановиться.
        make(&db, &backups, "000000000100", 1, KEEP).expect("старая копия");
        std::fs::write(
            backups.join(name("000000000900", 3)),
            b"SQLite format 3\0garbage",
        )
        .expect("битая копия");

        let best = best_usable(&backups).unwrap().expect("годная копия есть");
        assert!(best.usable);
        assert_eq!(best.file, name("000000000100", 1), "{}", best.file);
        assert!(best.problem.is_empty());
    }

    #[test]
    fn with_only_broken_copies_nothing_is_promised() {
        let dir = temp("best-none");
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("папка");
        std::fs::write(backups.join(name("000000000900", 1)), b"not a database")
            .expect("битая копия");

        // Никакой «лучшей из плохих»: предлагать восстановление, которое не
        // сработает, — хуже, чем честно сказать «не из чего».
        assert!(best_usable(&backups).unwrap().is_none());
    }

    #[test]
    fn no_backups_at_all_is_not_an_error_but_nothing() {
        let dir = temp("best-empty");
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("папка");
        assert!(best_usable(&backups).unwrap().is_none());
        // И папки может не быть вовсе — первый запуск.
        assert!(best_usable(&dir.join("нет-такой")).unwrap().is_none());
    }
}
