//! Список имён и выбранной записи. Это не изоляция памяти и прав.
//! Ошибки чтения не превращаются в пустой список; изменения внутри процесса
//! сериализованы и подготавливаются во временном файле перед заменой.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Person {
    pub id: String,
    pub name: String,
    /// Только метка; никаких ограничений действий не устанавливает.
    pub guest: bool,
    /// Историческое поле списка, не счётчик фактов из памяти.
    pub facts: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Book {
    pub current: String,
    pub people: Vec<Person>,
    /// Максимальный выданный номер; старые файлы не содержат это поле.
    #[serde(default)]
    next_id: u64,
}

static LOCK: Mutex<()> = Mutex::new(());

/// Тесты используют отдельную папку на поток, никогда не настоящий профиль (D-018).
pub fn file() -> PathBuf {
    base_dir().join("ZShelper").join("people.json")
}

fn base_dir() -> PathBuf {
    #[cfg(test)]
    {
        std::env::temp_dir().join(format!(
            "zshelper-people-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ))
    }
    #[cfg(not(test))]
    {
        std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
    }
}

fn validate(book: &Book) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    let mut names = std::collections::HashSet::new();
    for person in &book.people {
        if person.id.trim().is_empty() || !ids.insert(person.id.as_str()) {
            return Err("файл людей содержит пустой или повторный id".to_string());
        }
        let name = person.name.trim().to_lowercase();
        if name.is_empty() || !names.insert(name) {
            return Err("файл людей содержит пустое или повторное имя".to_string());
        }
    }
    if (book.people.is_empty() && !book.current.is_empty())
        || (!book.people.is_empty() && !ids.contains(book.current.as_str()))
    {
        return Err("файл людей содержит неверный выбранный id".to_string());
    }
    Ok(())
}

fn load_from(path: &Path) -> Result<Book, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Book::default()),
        Err(error) => return Err(format!("не удалось прочитать файл людей: {error}")),
    };
    let book: Book = serde_json::from_str(&text)
        .map_err(|error| format!("файл людей повреждён или имеет неверный формат: {error}"))?;
    validate(&book)?;
    Ok(book)
}

pub fn load() -> Result<Book, String> {
    let _guard = LOCK
        .lock()
        .map_err(|_| "список людей недоступен: перезапустите приложение".to_string())?;
    load_from(&file())
}

fn save_to(path: &Path, book: &Book) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|error| format!("папка людей: {error}"))?;
    }
    let text = serde_json::to_string_pretty(book).map_err(|error| error.to_string())?;
    crate::schedule::atomic_file::save(path, format!("{text}\n").as_bytes())
}

fn update_at<F>(path: &Path, change: F) -> Result<Book, String>
where
    F: FnOnce(&mut Book) -> Result<(), String>,
{
    let _guard = LOCK
        .lock()
        .map_err(|_| "список людей недоступен: перезапустите приложение".to_string())?;
    let mut book = load_from(path)?;
    // Учесть старые id до удаления, иначе их номер можно выдать повторно.
    let highest = book
        .people
        .iter()
        .filter_map(|p| p.id.strip_prefix('p')?.parse::<u64>().ok())
        .max()
        .unwrap_or(0);
    book.next_id = book.next_id.max(highest);
    change(&mut book)?;
    validate(&book)?;
    save_to(path, &book)?;
    Ok(book)
}

fn add_at(path: &Path, name: &str, guest: bool) -> Result<Book, String> {
    update_at(path, |book| {
        let name = name.trim();
        if name.is_empty() {
            return Err("имя не названо".to_string());
        }
        if book
            .people
            .iter()
            .any(|p| p.name.trim().to_lowercase() == name.to_lowercase())
        {
            return Err(format!("«{name}» уже есть"));
        }
        // Для старых файлов учитываем все существующие номера; после первой
        // записи счётчик хранится и не уменьшается при удалении.
        let mut number = book.next_id;
        let id = loop {
            number = number
                .checked_add(1)
                .ok_or_else(|| "исчерпаны id людей".to_string())?;
            let id = format!("p{number}");
            if !book.people.iter().any(|p| p.id == id) {
                break id;
            }
        };
        book.next_id = number;
        book.people.push(Person {
            id: id.clone(),
            name: name.to_string(),
            guest,
            facts: 0,
        });
        if book.current.is_empty() {
            book.current = id;
        }
        Ok(())
    })
}

pub fn add(name: &str, guest: bool) -> Result<Book, String> {
    add_at(&file(), name, guest)
}

fn switch_at(path: &Path, id: &str) -> Result<Book, String> {
    update_at(path, |book| {
        if !book.people.iter().any(|person| person.id == id) {
            return Err("такого человека нет: возможно, профиль уже удалён".to_string());
        }
        book.current = id.to_string();
        Ok(())
    })
}

pub fn switch(id: &str) -> Result<Book, String> {
    switch_at(&file(), id)
}

fn remove_at(path: &Path, id: &str) -> Result<Book, String> {
    update_at(path, |book| {
        if !book.people.iter().any(|person| person.id == id) {
            return Err("такого человека нет: возможно, профиль уже удалён".to_string());
        }
        if book.people.len() <= 1 {
            return Err("единственного человека нельзя удалить из списка".to_string());
        }
        book.people.retain(|person| person.id != id);
        if book.current == id {
            book.current = book
                .people
                .first()
                .map(|person| person.id.clone())
                .unwrap_or_default();
        }
        Ok(())
    })
}

pub fn remove(id: &str) -> Result<Book, String> {
    remove_at(&file(), id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean_path() -> PathBuf {
        let path = file();
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
        path
    }

    /// D-018: тесты не пишут в настоящий список и изолированы по потоку.
    #[test]
    fn tests_do_not_touch_the_real_list_of_people() {
        let path = file();
        assert!(path.display().to_string().contains("zshelper-people-test-"));
        let other = std::thread::spawn(file).join().expect("поток");
        assert_ne!(path, other);
    }

    /// D-054, шаг 164: сломанный файл не считается пустым и не перезаписывается.
    #[test]
    fn unreadable_or_invalid_file_blocks_every_mutation() {
        let path = clean_path();
        assert!(load_from(&path).unwrap().people.is_empty());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        for broken in [
            "{ broken",
            r#"{"current":"p1","people":[{"id":"p1","name":"a","guest":false,"facts":0},{"id":"p1","name":"b","guest":false,"facts":0}]}"#,
            r#"{"current":"missing","people":[{"id":"p1","name":"a","guest":false,"facts":0}]}"#,
        ] {
            std::fs::write(&path, broken).unwrap();
            assert!(load_from(&path).is_err());
            assert!(add_at(&path, "Новый", false).is_err());
            assert!(switch_at(&path, "p1").is_err());
            assert!(remove_at(&path, "p1").is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), broken);
        }
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(load_from(&path).is_err());
        assert!(add_at(&path, "Новый", false).is_err());
        assert!(path.is_dir());
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    /// D-055, шаг 164: старые и удалённые id не сталкиваются с новыми.
    #[test]
    fn legacy_ids_are_preserved_and_deleted_numbers_not_reused() {
        let path = clean_path();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let legacy = r#"{"current":"p1","people":[{"id":"p1","name":"Аня","guest":false,"facts":0},{"id":"p3","name":"Борис","guest":true,"facts":0}]}"#;
        std::fs::write(&path, legacy).unwrap();
        remove_at(&path, "p3").unwrap();
        let result = add_at(&path, "Вера", false).unwrap();
        assert_eq!(result.people[1].id, "p4");
        remove_at(&path, "p4").unwrap();
        let result = add_at(&path, "Гость", true).unwrap();
        assert_eq!(result.people[1].id, "p5");
        assert!(add_at(&path, " аНя ", false).is_err());
        assert!(switch_at(&path, "no").is_err());
        assert!(remove_at(&path, "no").is_err());
        assert_eq!(switch_at(&path, "p5").unwrap().current, "p5");
        assert_eq!(remove_at(&path, "p5").unwrap().current, "p1");
        assert!(remove_at(&path, "p1").is_err());
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn ten_people_in_a_row_are_all_kept() {
        let path = clean_path();
        for i in 0..10 {
            add_at(&path, &format!("человек {i}"), false).unwrap();
        }
        assert_eq!(load_from(&path).unwrap().people.len(), 10);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    /// D-054: конкурирующие изменения не читают одну старую версию.
    #[test]
    fn concurrent_adds_do_not_overwrite_each_other() {
        let path = clean_path();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
        let threads: Vec<_> = (0..8)
            .map(|i| {
                let path = path.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    add_at(&path, &format!("человек {i}"), false).unwrap();
                })
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
        let book = load_from(&path).unwrap();
        assert_eq!(book.people.len(), 8);
        assert_eq!(book.next_id, 8);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
