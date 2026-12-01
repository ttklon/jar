import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { isTauri, people, personAdd, personRemove, personSwitch } from "../ipc";
import type { PeopleBook } from "../ipc";
import { edit as factEdit, editPreference, willDo as willDoEdit } from "../lib/factEdit";
import type { Preference } from "../lib/preferences";
import { EMPTY as EMPTY_BOOK, CHANNELS, allows as channelAllows, type Book as GrantBook } from "../lib/grants";
import { adminNeeded, checks as windowsChecks, forSecondUser, notDo as windowsNotDo, place as dataPlace, type Data as WinData } from "../lib/windowsUsers";
import { ENOUGH, afterImport, decides as memoryDecides, mayOffer, mayStore, refuse, hint as memoryHint, type Refusal } from "../lib/notSecurity";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "16px" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  list: { display: "flex", flexDirection: "column", gap: "8px", margin: 0, padding: 0, listStyle: "none" },
  row: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  wide: { minWidth: "220px", minHeight: "44px" },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

export function People() {
  const styles = useStyles();
  const [book, setBook] = useState<PeopleBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [guest, setGuest] = useState(false);
  const [remove, setRemove] = useState<{ id: string; name: string } | null>(null);
  const request = useRef(0);
  const locked = useRef(false);
  const tauri = isTauri();
  const load = useCallback(() => {
    if (locked.current) return;
    const id = ++request.current;
    setBook(null);
    setError(null);
    setNotice(null);
    setRemove(null);
    people().then((got) => {
      if (request.current === id) setBook(got);
    }).catch((reason: unknown) => {
      if (request.current === id) setError(`Не удалось прочитать список людей: ${String(reason)}`);
    });
  }, []);
  useEffect(() => {
    load();
    return () => { request.current++; };
  }, [load]);

  const change = (work: () => Promise<PeopleBook>, verified: (got: PeopleBook) => boolean, success: string, onSuccess?: () => void) => {
    if (locked.current || book === null || !tauri) return;
    locked.current = true;
    setBusy(true);
    setNotice(null);
    const id = ++request.current;
    void work().then((got) => {
      if (request.current !== id) return;
      if (!verified(got)) throw new Error("ответ не подтверждает изменение");
      setBook(got);
      setNotice(success);
      onSuccess?.();
    }).catch((reason: unknown) => {
      if (request.current !== id) return;
      // Даже при отказе записи замена могла произойти. Повторять нельзя до чтения.
      setBook(null);
      setRemove(null);
      setError(`Итог изменения неизвестен: ${String(reason)}. Изменение могло сохраниться; перечитайте список перед повтором.`);
    }).finally(() => {
      locked.current = false;
      if (request.current === id) setBusy(false);
    });
  };

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>Люди</Text>
        <Text className={styles.lead} weight="semibold" block>
          Список хранит имена, но выбор профиля не разделяет память и разрешения.
          Метка гостя не ограничивает действия. Не используйте профили как защиту данных или прав.
        </Text>
      </div>
      <div className={styles.card}>
        <Text weight="semibold" block>Список людей</Text>
        {!tauri ? <Text className={styles.muted} block>В браузере список людей недоступен.</Text> : null}
        {error ? <div role="alert"><Text>{error}</Text><Button onClick={load} disabled={busy}>Перечитать список</Button></div> : null}
        {book === null && !error ? <div role="status"><Spinner size="tiny" /><Text> Читаю список людей…</Text></div> : null}
        {tauri && book !== null ? (
          <>
            {book.people.length === 0 ? <Text className={styles.muted}>В списке пока нет людей.</Text> : (
              <ul className={styles.list}>
                {book.people.map((person) => <li key={person.id} className={styles.row}>
                  <Text>{person.name}{person.id === book.current ? " — выбран в списке" : ""}{person.guest ? " · гость (метка)" : ""}</Text>
                  <span className={styles.row}>
                    <Button disabled={busy || person.id === book.current} onClick={() => change(
                      () => personSwitch(person.id), (got) => got.current === person.id && got.people.some((item) => item.id === person.id),
                      `Выбран профиль «${person.name}». Сохранность черновика, идущих дел и модели не проверяется.`,
                    )}>Выбрать {person.name}</Button>
                    <Button disabled={busy || book.people.length <= 1} onClick={() => setRemove({ id: person.id, name: person.name })}>Удалить {person.name}</Button>
                  </span>
                </li>)}
              </ul>
            )}
            {remove !== null ? <div role="group" aria-label={`Удаление ${remove.name}`} className={styles.card}>
              <Text>Удалить «{remove.name}» из списка? Это не удаляет общую память и разрешения. Отмена после удаления не предусмотрена.</Text>
              <div className={styles.row}>
                <Button disabled={busy} onClick={() => change(
                  () => personRemove(remove.id), (got) => !got.people.some((item) => item.id === remove.id),
                  `«${remove.name}» удалён из списка.`, () => setRemove(null),
                )}>Подтвердить удаление</Button>
                <Button disabled={busy} onClick={() => setRemove(null)}>Отмена</Button>
              </div>
            </div> : null}
            <div className={styles.row}>
              <Input aria-label="Имя человека" value={name} onChange={(_, data) => setName(data.value)} disabled={busy} />
              <label><input type="checkbox" checked={guest} disabled={busy} onChange={(event) => setGuest(event.target.checked)} /> гость (метка)</label>
              <Button disabled={busy || name.trim() === ""} onClick={() => {
                const wanted = name.trim();
                const existing = new Set(book.people.map((person) => person.id));
                change(() => personAdd(wanted, guest), (got) => got.people.some((person) => !existing.has(person.id) && person.name === wanted && person.guest === guest),
                  `«${wanted}» добавлен в список.`, () => { setName(""); setGuest(false); });
              }}>Добавить</Button>
            </div>
          </>
        ) : null}
        {notice !== null ? <Text role="status">{notice}</Text> : null}
      </div>
      <div className={styles.card}>
        <Text weight="semibold" block>Переключение и перенос</Text>
        <Text className={styles.muted} block>
          Сохранность черновика, идущих дел и модели при переключении не проверяется.
          Перенос профиля и его памяти на другой компьютер пока не подключён; файл здесь не создаётся и не импортируется.
        </Text>
      </div>
      {/* Шаг 132: память не влияет на безопасность. Механизм памяти учится на
          повторениях, и рядом с безопасностью это опасно: «часто даёт доступ» —
          наблюдение, «согласен на доступ» — решение, и из наблюдения оно не
          выводится. Здесь видно все четыре способа, которыми память ломает
          безопасность, и что вместо них. */}
      {(() => {
        const empty: GrantBook = EMPTY_BOOK;
        const opened: GrantBook = {
          mic: { channel: "mic", at: Date.UTC(2026, 10, 1), revokedAt: null },
          net: { channel: "net", at: Date.UTC(2026, 10, 1), revokedAt: null },
          files: { channel: "files", at: Date.UTC(2026, 10, 1), revokedAt: null },
        };
        const fact = { kind: "folder", value: "D:\\Отчёты", times: 5 };
        const hintOpened = memoryHint(fact, opened);
        const hintClosed = memoryHint(fact, empty);
        let refusals: Refusal[] = [];
        refusals = refuse(refusals, "files", "D:\\Личное", 1);
        refusals = refuse(refusals, "files", "D:\\Личное", 2);
        const second = mayOffer(refusals, "files", "D:\\Личное");
        refusals = refuse(refusals, "files", "D:\\Личное", 3);
        const third = mayOffer(refusals, "files", "D:\\Личное");
        const imported = afterImport(empty, {
          preferences: [{ kind: "grant" }, { kind: "доступ" }, { kind: "тема" }],
        });
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Пример: память не выдаёт разрешений
            </Text>
            <Text className={styles.muted} block>Это учебный сценарий, не проверка ваших разрешений или памяти.</Text>
            <Text className={styles.muted} block>
              {memoryDecides({ kind: "folder", value: "D:\\Отчёты" }).why}
            </Text>
            <Text className={styles.muted} block>
              {`пять раз открывали папку, каналы открыты: ${
                hintOpened.kind === "ask" ? hintOpened.because : hintOpened.kind === "silent" ? hintOpened.because : "молчит"
              }`}
            </Text>
            <Text className={styles.muted} block>
              {`то же, но каналы закрыты: ${
                hintClosed.kind === "silent" ? hintClosed.because : hintClosed.kind === "ask" ? hintClosed.because : "молчит"
              }`}
            </Text>
            <ul className={styles.list}>
              <li>
                <Text className={styles.muted}>{`отказ второй раз: ${second.said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`отказ ${ENOUGH}-й раз: ${third.said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`записать «${"доступ"}» в память: ${mayStore("доступ").said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`записать «${"тема"}» в память: ${mayStore("тема").ok ? "можно — это предпочтение, а не согласие" : mayStore("тема").said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`после переноса файла: ${imported.said}`}</Text>
              </li>
            </ul>
            <Text className={styles.muted} block>
              {`в примере каналы с согласием: ${CHANNELS.filter((channel) => channelAllows(opened, channel)).join(", ")}`}
            </Text>
          </div>
        );
      })()}

      {/* Шаг 143: пользователь Windows — не то же, что профиль программы. У
          Windows несколько учётных записей на одной машине, и они **не видят
          файлов друг друга**; у программы несколько человек в одной папке с
          общим диском. Путать их значит либо показать чужие дела, либо
          сломать запуск второму пользователю. */}
      {(() => {
        const kinds: readonly WinData[] = ["память", "журнал", "настройки", "модель", "автозапуск"];
        const actions = ["install", "autostart", "memory", "model", "update"] as const;
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Пример: учётные записи Windows и профили программы
            </Text>
            <Text className={styles.muted} block>Это пример правил, а не проверка вашего компьютера и прав доступа.</Text>
            {kinds.map((kind) => {
              const got = dataPlace(kind);
              return (
                <Text key={`place-${kind}`} className={styles.muted} block>
                  {`${kind}: ${got.where === "appdata" ? "папка пользователя (%APPDATA%)" : got.where === "shared" ? "общая на машину" : "Program Files"} — ${got.why}`}
                </Text>
              );
            })}
            <Text className={styles.muted} block>
              {`что увидит второй пользователь Windows: ${forSecondUser().join("; ")}`}
            </Text>
            {actions.map((what) => {
              const got = adminNeeded(what);
              return (
                <Text key={`admin-${what}`} className={styles.muted} block>
                  {`администратор для «${what === "install" ? "установки" : what === "autostart" ? "автозапуска" : what === "memory" ? "памяти" : what === "model" ? "модели" : "обновления"}»: ${got.needed ? "нужен" : "не нужен"} — ${got.said}`}
                </Text>
              );
            })}
            <Text className={styles.muted} block>
              {`что проверяется: ${windowsChecks().join("; ")}`}
            </Text>
            <Text className={styles.muted} block>
              {`чего нельзя: ${windowsNotDo().join("; ")}`}
            </Text>
          </div>
        );
      })()}

      {/*
        Шаг 147: факт можно поправить, а не только удалить. Экран памяти знал одну
        кнопку — «удалить», и это честно только пока жизнь не меняется. Папка
        переехала с D:\Отчёты на D:\Отчёты 2024, и единственным способом было
        стереть привычку и ждать двух повторов заново. Обычная правка переносит
        счётчик и причину; при слиянии остаётся причина существующего факта.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>Пример: поправить факт, а не стереть его</Text>
        <Text className={styles.muted} block>Это пример; факты в вашей памяти здесь не меняются.</Text>
        {(() => {
          const memory: readonly Preference[] = [
            { kind: "folder", value: "D:\\Отчёты", times: 7, last: 1, why: "вы открывали её семь раз" },
            { kind: "folder", value: "D:\\Отчёты 2024", times: 2, last: 2, why: "два раза подряд" },
          ];
          const before = willDoEdit({ label: "D:\\Отчёты", times: 7 }, "D:\\Отчёты 2024");
          const empty = willDoEdit({ label: "D:\\Отчёты", times: 7 }, "  ");
          const merged = editPreference({ id: "folder:D:\\Отчёты", value: "D:\\Отчёты 2024" }, memory);
          // Регистр — не новый факт: «d:\отчёты» и «D:\Отчёты» одна папка, и
          // правка регистра не должна стирать привычку.
          const same = editPreference({ id: "folder:D:\\Отчёты", value: "d:\\отчёты" }, memory);
          const missing = editPreference({ id: "folder:E:\\нет", value: "E:\\есть" }, memory);
          // `edit` — та же правка, но по обоим спискам сразу: предпочтения и способы.
          const both = factEdit({ id: "folder:D:\\Отчёты", value: "D:\\Отчёты 2024" }, memory, []);
          return (
            <>
              <Text className={styles.muted} block>{`до правки: ${before}`}</Text>
              <Text className={styles.muted} block>{`пустое значение: ${empty}`}</Text>
              <Text className={styles.muted} block>{`после правки: ${merged.said}`}</Text>
              <Text className={styles.muted} block>
                {`два факта про одну папку — вопрос «чему верить» там, где его нет: объединено — ${merged.merged ? "да" : "нет"}; привычек осталось ${merged.preferences.length}`}
              </Text>
              <Text className={styles.muted} block>{`правка только регистра: ${same.said}`}</Text>
              <Text className={styles.muted} block>{`правка того, чего нет: ${missing.said}`}</Text>
              <Text className={styles.muted} block>{`та же правка по обоим спискам: ${both.ok ? "получилось" : "нет"} — ${both.said}`}</Text>
            </>
          );
        })()}
      </div>
    </div>
  );
}
