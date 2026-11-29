import { useState } from "react";
import { Button, Badge, Text } from "@fluentui/react-components";
import { makeStyles, tokens } from "@fluentui/react-components";
import dataJson from "../../data/licenses.json";
import {
  UNKNOWN,
  agrees,
  copyleft,
  elsewhere,
  rows,
  source,
  unknownNote,
  type LicenseData,
} from "../lib/licenses";
import { due, nextReview, overdueDays, plan as reviewPlan } from "../lib/quarterly";
import { audit as auditBorrowed, table as borrowedTable } from "../lib/borrowed";
import { LINES as BORROWED_LINES, audit as borrowedLicenseAudit, ifTakeCode, type License as BorrowedLicense } from "../lib/borrowedLicense";

/**
 * Экран «Лицензии» (шаг 217).
 *
 * Зачем отдельный экран, а не абзац в настройках. «Бесплатно» — обещание, а
 * обещание проверяют списком. До этого лицензии лежали в трёх местах, и ни одно
 * не было полным; человек верил слову, потому что проверить было нечем.
 *
 * Что сделано нарочно:
 *
 *  * **одна таблица**, отсортированная по числу пакетов: сначала большое;
 *  * **число словами и цифрами**, а не полосками: полоска на 487 и на 285
 *    выглядит почти одинаково, а разница в двести пакетов — нет;
 *  * **«не объявлено» — отдельная строка, а не пустое место.** Пропуск читается
 *    как «всё хорошо», хотя это «мы не знаем», и разница здесь важнее удобства;
 *  * **копилефт — отдельным блоком сверху**. Если он появится, человек узнает
 *    это первым, а не последним;
 *  * **источник под таблицей**: без него это цифры, с ним — проверяемые цифры.
 */
const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "16px" },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "70ch" },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    "& th": { textAlign: "left", padding: "8px 12px", fontWeight: tokens.fontWeightSemibold },
    "& td": { padding: "8px 12px" },
    "& tr": { borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  },
  count: { textAlign: "right", fontVariantNumeric: "tabular-nums" },
  total: { fontWeight: tokens.fontWeightSemibold },
  note: { color: tokens.colorNeutralForeground2, maxWidth: "70ch" },
  alarm: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "12px 16px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorPaletteRedBorder2}`,
    backgroundColor: tokens.colorPaletteRedBackground1,
  },
});

/**
 * Ключ, под которым лежит дата последнего пересмотра.
 *
 * Отдельным ключом, а не в данных лицензий: `data/licenses.json` генерируется
 * из блокировок, и любая генерация стёрла бы ручную отметку. Память о том,
 * **когда смотрели**, — это человек, а не сборочный скрипт.
 */
export const REVIEWED_KEY = "zshelper.licenses.reviewed";

/**
 * Шаг 129: лицензии, о которых стоит подумать **до** того, как код взят.
 *
 * Не список пакетов, а три примера того, как решается вопрос: свободная,
 * копилефт и неизвестная. Человек видит цену решения, а не запрет.
 */
const LICENSE_SAMPLE: readonly BorrowedLicense[] = ["mit", "gpl", "unknown"];

export interface LicensesProps {
  /** Данные приходят явно: экран не читает файлы, чтобы его можно было проверить. */
  data?: LicenseData;
  /** Сегодняшний день — явно, чтобы «пора ли» проверялось без часов. */
  today?: number;
  /** Когда таблицу смотрели в последний раз. `null` — не смотрели ни разу. */
  reviewedAt?: number | null;
  /** Принять пересмотр. Возвращает момент отметки; `null` — не приняли. */
  onReviewed?: (at: number) => void;
}

/** Прочитать дату пересмотра из хранилища. Испорченное значение — «не смотрели». */
export function readReviewed(storage: Pick<Storage, "getItem"> | null): number | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(REVIEWED_KEY);
    if (raw === null) return null;
    const at = Number(raw);
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    // Хранилище недоступно — не беда: «не смотрели» честнее выдуманной даты.
    return null;
  }
}

/** Записать дату пересмотра. Не записалось — вернёт `false`, а не соврёт. */
export function saveReviewed(storage: Pick<Storage, "setItem"> | null, at: number): boolean {
  if (storage === null) return false;
  try {
    storage.setItem(REVIEWED_KEY, String(at));
    return true;
  } catch {
    return false;
  }
}

export function Licenses({
  data = dataJson as unknown as LicenseData,
  today = Date.now(),
  reviewedAt,
  onReviewed,
}: LicensesProps) {
  const styles = useStyles();
  // Без явного `reviewedAt` экран читает память сам: иначе отметка не пережила
  // бы перезапуск, и «таблицу ещё не пересматривали» стало бы вечным.
  const [stored, setStored] = useState<number | null>(() =>
    reviewedAt === undefined ? readReviewed(globalThis.localStorage ?? null) : null,
  );
  const seen = reviewedAt !== undefined ? reviewedAt : stored;
  const [saved, setSaved] = useState<string | null>(null);
  const table = rows(data);
  const health = agrees(data);
  const risky = copyleft(data);

  return (
    <div className={styles.root}>
      {/* Правило репозитория: у каждого экрана главный заголовок первого уровня.
          Без него диктор не знает, куда попал, а «Лицензии» — экран, а не абзац. */}
      <Text as="h1" size={600} weight="semibold">
        Лицензии всего встроенного
      </Text>
      <Text className={styles.lead}>
        Всё встроенное — одной таблицей. Числа взяты из блокировок проекта, а не из памяти:
        лицензию можно сверить, открыв `package-lock.json` или `Cargo.lock`.
      </Text>

      {/* Расхождение в счёте — не мелочь: таблица, которая не сходится, врёт
          молча. Показываем громко и первым. */}
      {!health.ok ? (
        <div className={styles.alarm} role="alert">
          <Text weight="semibold">Таблица не сходится: {health.why}</Text>
          <Text>Пока это так, числам ниже верить нельзя — и это честнее, чем показать их без пометки.</Text>
        </div>
      ) : null}

      {risky.length > 0 ? (
        <div className={styles.alarm} role="alert">
          <Text weight="semibold">Копилефт среди встроенного: {risky.length}</Text>
          <ul>
            {risky.map((pack) => (
              <li key={`${pack.kind}-${pack.name}`}>
                {pack.name} — {pack.license}
              </li>
            ))}
          </ul>
          <Text>Это меняет ответ на «можно ли это распространять», поэтому названо до таблицы.</Text>
        </div>
      ) : null}

      <table className={styles.table}>
        <caption className={styles.note}>
          Всего {data.total} пакетов: {Object.entries(data.kinds)
            .map(([kind, count]) => `${kind} ${count}`)
            .join(", ")}.
        </caption>
        <thead>
          <tr>
            <th scope="col">Лицензия</th>
            <th scope="col" className={styles.count}>
              Пакетов
            </th>
          </tr>
        </thead>
        <tbody>
          {table.map((row) => (
            <tr key={row.license}>
              <td>
                {row.license}
                {row.license === UNKNOWN ? (
                  <>
                    {" "}
                    <Badge appearance="tint" color="warning">
                      не значит «нет лицензии»
                    </Badge>
                  </>
                ) : null}
              </td>
              <td className={styles.count}>{row.count}</td>
            </tr>
          ))}
          <tr className={styles.total}>
            <td>Всего</td>
            <td className={styles.count}>{data.total}</td>
          </tr>
        </tbody>
      </table>

      {data.unknown > 0 ? <Text className={styles.note}>{unknownNote(data)}</Text> : null}
      <Text className={styles.note}>{elsewhere()}</Text>
      <Text className={styles.note}>{source(data)}</Text>

      {/*
        Шаг 112: лицензии говорят, откуда **пакеты**, и молчат о том, что
        взято приёмом у других продуктов. Это разные вещи: пакет с лицензией
        можно использовать целиком, а приём — только если названа боль, которую
        он закрывает, и то, чего мы из него **не** взяли. Иначе «взяли идею» и
        «скопировали продукт» выглядят одинаково, и разница только в честности
        записи.
      */}
      <div className={styles.note}>
        <Text weight="semibold" block>
          Что взято приёмом, а не кодом
        </Text>
        <Text block>{`проверка: ${auditBorrowed().said}`}</Text>
        {auditBorrowed().problems.map((problem) => (
          <Text key={problem} block role="alert">
            {problem}
          </Text>
        ))}
        <details>
          <summary>таблица заимствований: боль, чего не взяли, шаг плана</summary>
          <pre className={styles.note}>{borrowedTable()}</pre>
        </details>
      </div>

      {/*
        Шаг 129: `borrowed` говорит, что взято **приёмом**, и не отвечает на
        следующий вопрос — «а если понадобится взять код». Ответ решается не
        вкусом, а лицензией, и решается **молча**, если не назвать его заранее.
        Цена решения важнее запрета: «станет gpl» человек поймёт, «нельзя» —
        обойдёт.
      */}
      <div className={styles.note}>
        <Text weight="semibold" block>
          Приём лицензии не имеет — код имеет
        </Text>
        <Text block>
          {`проверка таблицы: ${borrowedLicenseAudit().said}`}
        </Text>
        <ul>
          {BORROWED_LINES.map((line) => (
            <li key={`${line.from}-${line.what}`}>
              {line.what} — {line.from} —{" "}
              {line.basis.kind === "idea"
                ? "взято как идея, кода не брали"
                : `взят код: ${line.basis.license}`}
            </li>
          ))}
        </ul>
        <Text block>Если однажды понадобится взять код:</Text>
        <ul>
          {LICENSE_SAMPLE.map((license) => (
            <li key={license}>
              {license}: {ifTakeCode(license)}
            </li>
          ))}
        </ul>
      </div>

      {/*
        Шаг 95: таблица верна на день, когда её посчитали, — и об этом надо
        сказать, иначе «не объявлено, копилефта нет» читается как вечное
        обещание. Правило `quarterly` как раз про это: мир меняется, автор может
        сменить лицензию при обновлении, а старая сверка об этом не узнает.
      */}
      <div className={styles.note}>
        <Text weight="semibold" block>
          {seen === null ? "Таблицу ещё не пересматривали" : due(seen, today) ? "Таблицу пора пересмотреть" : "Таблица свежая"}
        </Text>
        <Text block>
          {seen === null
            ? `сверка ниже верна на день сборки отчёта, а не навсегда: ближайший пересмотр — ${new Date(nextReview(today)).toISOString().slice(0, 10)}`
            : due(seen, today)
              ? `смотрели ${new Date(seen).toISOString().slice(0, 10)}, срок пересмотра наступил ${new Date(nextReview(seen)).toISOString().slice(0, 10)} и прошёл ${overdueDays(seen, today)} дн. назад — за это время пакеты успели обновиться, и лицензия с ними`
              : `смотрели ${new Date(seen).toISOString().slice(0, 10)}, следующий — ${new Date(nextReview(seen)).toISOString().slice(0, 10)}`}
        </Text>
        <Text block>Что проверяется при пересмотре:</Text>
        <ul>
          {reviewPlan(today).items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        {/* Кнопка не «пересмотрел» одним нажатием: она отмечает, что человек
            посмотрел все пункты выше, и только их. */}
        <Button
          size="small"
          appearance="subtle"
          onClick={() => {
            const at = Date.now();
            setStored(at);
            const ok = saveReviewed(globalThis.localStorage ?? null, at);
            setSaved(ok ? `пересмотр отмечен: ${new Date(at).toISOString().slice(0, 10)}` : "пересмотр не сохранился: хранилище недоступно — при следующем запуске об этом спросят снова");
            onReviewed?.(at);
          }}
        >
          отметил пересмотр
        </Button>
        {saved !== null ? (
          <Text block role="status" aria-live="polite">
            {saved}
          </Text>
        ) : null}
      </div>
    </div>
  );
}
