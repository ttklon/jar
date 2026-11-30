import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { facts as readFacts, forgetFact, isTauri, rememberFact } from "../ipc";
import { factsFromStored, summary as memorySummary, type Fact } from "../lib/memoryView";
import { accept, fileText } from "../lib/plainMemoryBridge";
import { search as searchMeaning } from "../lib/meaning";
import { fromFacts as memoryPage } from "../lib/memoryReport";
import { SHOWN, search as recallSearch, shortlist } from "../lib/recall";
import { load as loadGrants } from "../lib/grants";

/**
 * «Что я о вас помню» — один список, одна кнопка (шаг 263).
 *
 * Память без управления — это хранение чужих привычек без спроса. Человек должен
 * видеть **всё**, что приложение о нём запомнило, узнавать это своими словами и
 * забывать одним нажатием.
 *
 * Экран нарочно скучный: список и кнопки. Ни «очистить всё», ни режима
 * выделения — первое стирает нужное вместе с лишним, второе требует объяснения.
 */

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  row: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  label: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase300 },
  file: {
    width: "100%",
    minHeight: "160px",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    // Правка файла — не «поле ввода»: человеку нужен вид текста, а не формы.
    resize: "vertical",
  },
});

/**
 * «Что память знает обо мне» — одна страница на своём примере (шаг 90).
 *
 * Почему не просто `page`: страница — текст. Показывать её целиком значит
 * просить человека читать простыню. Поэтому строки отчёта разложены по
 * элементам, а страница целиком остаётся копией — для письма в поддержку.
 */
function MemoryPicture({ items }: { items: readonly Fact[] }) {
  const styles = useStyles();
  const reports = memoryCounted(items);
  if (reports === null) return null;
  const { rows, absent, said } = reports;
  return (
    <div>
      <Text weight="semibold" block>
        Что память знает обо мне
      </Text>
      {/* Без role="status": на карточке уже есть один живой регион, и второй
          заставил бы диктора читать сводку дважды. */}
      <Text className={styles.muted} block>
        {said}
      </Text>
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.what}>
            <Text className={styles.muted}>{`${row.what}: ${row.many} — например ${row.example} (${row.origin})`}</Text>
          </li>
        ))}
        {absent.map((line) => (
          <li key={line}>
            <Text className={styles.muted}>{`нет в памяти: ${line}`}</Text>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Отчёт по фактам экрана.
 *
 * Согласия читаются из того же хранилища, что и на экране «Голос»: «что вы обо
 * мне знаете» включает «что вам разрешено», и два разных ответа на один вопрос
 * недопустимы. В браузере хранилища нет — тогда `load` вернёт «ничего не
 * разрешено», и это правда.
 */
function memoryCounted(items: readonly Fact[]) {
  const got = memoryPage(items, loadGrants(globalThis.localStorage ?? ({} as Storage)), 0, Date.now());
  const said =
    got.rows.length === 0
      ? "фактов нет — память пуста"
      : `${got.rows.length} ${got.rows.length === 1 ? "вид" : "вида"} знаний: ${got.rows.map((row) => `${row.what} — ${row.many}`).join(", ")}`;
  return { rows: got.rows, absent: got.absent, said };
}

export function MemoryFacts() {
  const styles = useStyles();
  const [items, setItems] = useState<Fact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Текст файла памяти: `null` — не просили, строка — показан/правится. */
  const [fileTextShown, setFileTextShown] = useState<string | null>(null);
  const [fileSaid, setFileSaid] = useState<string | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const savingFileRef = useRef(false);
  const [forgetting, setForgetting] = useState(false);
  const forgettingRef = useRef(false);
  const [stored, setStored] = useState<{ key: string; value: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  /**
   * Что человек ищет в памяти — и что правило нашло.
   *
   * Пустая строка — поиска нет, показан весь список. Иначе показываются только
   * найденное и **причина** каждой находки: найденное по синониму отличается от
   * найденного буквально, иначе поиск «угадывает» поверх верного ответа.
   */
  const [query, setQuery] = useState("");
  const found = items === null || query.trim() === "" ? null : searchMeaning(items, query);

  const load = useCallback(() => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    setItems(null);
    setStored([]);
    readFacts()
      .then((got) => {
        setStored(got);
        // Ядро отдаёт пары «ключ — значение». `factsFromStored` оставляет за
        // фактом **настоящий ключ**: раньше мост собирал id вида
        // `folder:<значение>`, а в базе ключ другой (`вопрос:путь`), и кнопка
        // «забыть» удаляла то, чего нет — «удалено», а факт на месте.
        setItems(factsFromStored(got));
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => {
        loadingRef.current = false;
        setLoading(false);
      });
  }, []);

  useEffect(load, [load]);

  const forget = async (fact: Fact) => {
    if (forgettingRef.current || savingFileRef.current) return;
    forgettingRef.current = true;
    setForgetting(true);
    setDone(null);
    setError(null);
    try {
      await forgetFact(fact.id);
    } catch {
      setError("не удалось удалить факт; проверьте память и повторите");
      forgettingRef.current = false;
      setForgetting(false);
      return;
    }
    try {
      const got = await readFacts();
      setStored(got);
      setItems(factsFromStored(got));
      if (got.some((item) => item.key === fact.id)) {
        setError("факт остался в памяти после запроса на удаление; попробуйте ещё раз");
      } else {
        setDone(`после запроса факт не найден в списке: ${fact.label}. Если сказать это снова, факт может появиться заново`);
      }
    } catch {
      setItems(null);
      setStored([]);
      setError("запрос на удаление отправлен, но проверить память не удалось; прочитайте её снова");
    } finally {
      forgettingRef.current = false;
      setForgetting(false);
    }
  };

  /**
   * Показать память файлом (шаг 41, остаток: `plainMemory`).
   *
   * Не «скачать»: человеку нужен текст, который он может прочитать и
   * поправить. Скачивание прячет содержимое за кнопкой «открыть файл», а
   * правку делает возможной только в редакторе — здесь видно сразу.
   */
  const showFile = () => {
    const got = fileText(stored);
    setFileTextShown(got.text);
    setFileSaid(got.said);
  };

  /** Записываем последовательно: одинаковые ключи не должны гоняться друг с другом.
   * Ошибка одной записи не отменяет уже сохранённые и не скрывает остальные. */
  const acceptFile = async () => {
    if (fileTextShown === null || items === null || loadingRef.current || savingFileRef.current || forgettingRef.current) return;
    savingFileRef.current = true;
    setSavingFile(true);
    setFileSaid("записываю факты…");
    const got = accept(fileTextShown);
    let saved = 0;
    const failed: number[] = [];
    try {
      for (const [index, pair] of got.pairs.entries()) {
        try {
          await rememberFact(pair.key, pair.value);
          saved += 1;
        } catch {
          // Не повторяем содержимое факта или текст ошибки: в них могут быть
          // личные данные. Номер относится к прочитанным фактам, не к строкам.
          failed.push(index + 1);
        }
      }
      const result = [got.said, `записано ${saved} из ${got.pairs.length}`];
      if (failed.length > 0) {
        result.push(`не записаны факты по порядку чтения: ${failed.join(", ")}; проверьте память и повторите`);
      }
      if (got.carried > 0) {
        result.push("ответы на вопросы могут остаться под прежними ключами; проверьте список памяти");
      }
      setFileSaid(result.join("; "));
      load();
    } finally {
      savingFileRef.current = false;
      setSavingFile(false);
    }
  };

  return (
    <div className={styles.card}>
      <div>
        <Text weight="semibold" block>
          Что я о вас помню
        </Text>
        <Text className={styles.muted} block>
          Каждый факт удаляется одной кнопкой. Если сказать его снова, он может появиться заново.
        </Text>
      </div>

      {/* В браузере памяти нет: честно говорим это, а не показываем пустой список
          как факт «ничего не помню». */}
      {!isTauri() ? <Text className={styles.muted}>в браузере память не читается: приложение её здесь не ведёт</Text> : null}

      {items === null && error === null ? (
        <div role="status" aria-live="polite">
          <Spinner size="tiny" />
          <Text className={styles.muted}> читаю память…</Text>
        </div>
      ) : null}

      {error !== null ? (
        <Text role="alert" className={styles.muted}>
          {`память не ответила: ${error}`}
        </Text>
      ) : null}

      {error !== null && isTauri() ? (
        <Button size="small" appearance="secondary" onClick={load} disabled={loading || forgetting || savingFile}>
          прочитать память снова
        </Button>
      ) : null}

      {items !== null ? (
        <>
          <Text className={styles.muted}>{memorySummary(items)}</Text>

          {/* Шаг 90: картина, а не только строки. Человек приходит с вопросом
              «что вы обо мне знаете» — список из сорока строк на него не
              отвечает: в нём видно каждую строку и не видно картины. Здесь —
              по строке на вид, с одним примером (без полного пути) и с тем,
              чего в памяти нет. */}
          <MemoryPicture items={items} />

          {/* Поиск по смыслу: синоним, опечатка, латинская раскладка и слово
              действия — самые частые «не нашлось» на верный вопрос. Правило
              говорит, почему нашлось, а не только что нашлось. */}
          <Input
            aria-label="найти в памяти"
            placeholder="например: директория с отчётами"
            value={query}
            onChange={(_, data) => setQuery(data.value)}
          />
          {found !== null ? (
            <Text className={styles.muted} role="status" aria-live="polite">
              {found.said}
            </Text>
          ) : null}

          <ul className={styles.list}>
            {(found === null ? items : found.hits.map((hit) => hit.fact)).map((fact) => (
              <li key={fact.id} className={styles.row}>
                <span>
                  <Text className={styles.label}>{fact.label}</Text>
                  <Text className={styles.muted} block>
                    {/* Найденное объясняется причиной находки — она важнее
                        общего «запомнено по делам»: человек ищет, он должен
                        видеть, почему это то, а не просто что оно есть. */}
                    {found === null
                      ? fact.why === ""
                        ? "запомнено по вашим делам"
                        : fact.why
                      : found.hits.find((hit) => hit.fact.id === fact.id)?.because ??
                        (fact.why === "" ? "запомнено по вашим делам" : fact.why)}
                  </Text>
                </span>
                <Button size="small" appearance="subtle" aria-label={`забыть: ${fact.label}`} disabled={forgetting || savingFile} onClick={() => void forget(fact)}>
                  забыть
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {/* Что именно исчезло — словами правила, а не «готово». */}
      {done !== null ? (
        <Text className={styles.muted} role="status" aria-live="polite">
          {done}
        </Text>
      ) : null}

      {/* Файл памяти: тот же список, но глазами человека и в блокноте. */}
      {fileTextShown === null ? (
        <Button size="small" appearance="secondary" onClick={showFile} disabled={!isTauri() || items === null || loading || forgetting || savingFile}>
          показать файлом
        </Button>
      ) : (
        <div className={styles.row}>
          <Text className={styles.muted} block>
            Это ваш файл: поправьте строки и нажмите «принять правку». Строки, которые
            приложение не поймёт, будут названы, а не потеряны молча.
          </Text>
          <textarea
            aria-label="файл памяти"
            className={styles.file}
            value={fileTextShown}
            disabled={savingFile || forgetting}
            onChange={(event) => setFileTextShown(event.target.value)}
          />
          <div className={styles.row}>
            <Button size="small" appearance="primary" onClick={() => void acceptFile()} disabled={items === null || loading || savingFile || forgetting}>
              принять правку
            </Button>
            <Button size="small" appearance="subtle" onClick={() => setFileTextShown(null)} disabled={savingFile || forgetting}>
              закрыть
            </Button>
          </div>
        </div>
      )}

      {fileSaid !== null ? (
        <Text className={styles.muted} role="status" aria-live="polite">
          {fileSaid}
        </Text>
      ) : null}

      {/*
        Шаг 134: поиск словами человека. В памяти лежит `folder:D:\Отчёты`,
        а человек ищет «отчеты» — без диска, без слэшей и без точного регистра.
        Наивный поиск подстрокой этого не находит, и человек делает вывод
        «приложение не помнит», хотя помнит.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Найти в памяти своими словами
        </Text>
        {(() => {
          // Пример памяти — только для этой карточки: живая память в браузере
          // пуста, и три разных «ничего» на ней неразличимы, а именно разница
          // между ними и есть предмет шага.
          const sample: Fact[] = [
            {
              id: "folder:D:\\Отчёты",
              kind: "folder",
              label: "папка «Отчёты»",
              why: "открывали пять раз",
              removable: true,
              because: "",
            },
            {
              id: "folder:D:\\Фото 2024",
              kind: "folder",
              label: "папка «Фото 2024»",
              why: "открывали дважды",
              removable: true,
              because: "",
            },
            {
              id: "method:переименуй фото",
              kind: "method",
              label: "переименовать фото",
              why: "так просили три раза",
              removable: true,
              because: "",
            },
          ];
          const found = recallSearch(sample, "папка с отчетами");
          const short = shortlist(found.hits);
          const empty = recallSearch([], "отчёты");
          const blank = recallSearch(sample, "");
          const miss = recallSearch(sample, "марсианский грунт");
          return (
            <>
              <Text className={styles.muted} block>
                {`«папка с отчетами» → ${found.said}`}
              </Text>
              {short.shown.map((hit) => (
                <Text key={`hit-${hit.fact.id}`} className={styles.muted} block>
                  {`найдено: ${hit.fact.label} — ${hit.because}`}
                </Text>
              ))}
              {short.more > 0 ? (
                <Text className={styles.muted} block>
                  {short.said}
                </Text>
              ) : null}
              {/* Три разных «ничего»: пустая память, пустой вопрос и не тот
                  запрос — это три разных факта, и лечить их надо по-разному. */}
              <Text className={styles.muted} block>
                {`память пуста: ${empty.said}`}
              </Text>
              <Text className={styles.muted} block>
                {`вопрос пустой: ${blank.said}`}
              </Text>
              <Text className={styles.muted} block>
                {`не то слово: ${miss.said}`}
              </Text>
              <Text className={styles.muted} block>
                {`показываю не больше ${SHOWN}: остальное — «уточните запрос», а не «всё, что нашлось»`}
              </Text>
            </>
          );
        })()}
      </div>
    </div>
  );
}
