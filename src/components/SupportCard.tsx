import { useState } from "react";
import { Button, makeStyles, Text, tokens } from "@fluentui/react-components";
import { fileName, hasPaths, manifest, neverInside, always, type Part } from "../lib/supportArchive";
import { whyOne, reply, notDo as oneNotDo, checks as oneChecks, type Case } from "../lib/supportOneReply";
import { attach, questions, safeToSend, withoutFiles, notDo as askNotDo } from "../lib/supportQuestions";

/**
 * «Помощь: одно письмо» (шаг 109).
 *
 * Обычная поддержка — переписка из пяти писем, где первые три — «пришлите
 * журнал», «а какой версии», «а скриншот». Человек, у которого что-то не
 * сработало, платит за это временем, а мы — потерянными деталями: переписка
 * идёт через пересказ, и пересказ всегда хуже отчёта.
 *
 * Здесь три модуля сведены в один порядок работы — и это и есть смысл:
 * **вопросы → что приложить → архив → проверка перед отправкой**. По
 * отдельности они и были по отдельности: вопросы без архива, архив без
 * проверки, ответ поддержки без состояния дела.
 *
 * Три правила, которые видно на экране:
 *
 *  * **состояние дела — не текст письма.** Ответ строится по состоянию
 *    (`reply`), а не по вежливым фразам: «воспроизвели — делать ничего не
 *    нужно» отличается от «пришлите архив» на одну ветку, и это разница между
 *    «работайте дальше» и «подождите нас»;
 *  * **архив проверяется до отправки.** `hasPaths` ищет в манифесте полные
 *    пути: файл уходит наружу, и «вычищено» — обещание, которое надо
 *    подкрепить, а не упомянуть;
 *  * **чего в архиве нет — сказано списком.** Память и профили не попадают
 *    внутрь, и это не «мы уважаем приватность», а перечисление.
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
  row: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" },
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  bad: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200 },
});

/**
 * Что приложение кладёт в архив. Не «всё, что нужно» — конкретные части с
 * тем, что это такое: по манифесту человек видит, за что расписывается.
 */
const PARTS: readonly Part[] = [
  { name: "version.txt", about: "версия программы и формата архива", size: 3 },
  { name: "journal-24h.log", about: "журнал за сутки, секреты вычищены", size: 2100 },
  // Память в архив не идёт, и это проверяет сам манифест — покажем отказ.
  { name: "memory.md", about: "память: факты и предпочтения", size: 420 },
];

export function SupportCard() {
  const styles = useStyles();
  const [caseState, setCaseState] = useState<Case>({ answered: 0, canAttach: false, reproduced: false });

  const built = manifest(PARTS, "ZShelper 1.0.0");
  const zip = fileName(new Date(), "ZShelper 1.0.0");
  const answer = reply(caseState);
  // Проверка идёт по тому же тексту, что человек видит, а не по отдельному
  // образцу: проверенный образец доказывает только себя.
  const leak = hasPaths(built.manifest.text);

  return (
    <div className={styles.card}>
      <div>
        <Text weight="semibold" block>
          Помощь: одно письмо, а не переписка
        </Text>
        <Text className={styles.muted} block>
          {whyOne()[0]}
        </Text>
      </div>

      <ul className={styles.list}>
        {questions().map((item) => (
          <li key={item.ask}>
            <Text className={styles.muted} block>
              {`${item.must ? "обязательно" : "если знаете"}: ${item.ask}`}
            </Text>
            <Text className={styles.muted} block>
              {`зачем: ${item.why}`}
            </Text>
          </li>
        ))}
      </ul>

      <ul className={styles.list}>
        {attach().map((item) => (
          <li key={item.what}>
            <Text className={styles.muted}>{`${item.what} — ${item.how}`}</Text>
          </li>
        ))}
      </ul>

      {/* Архив: имя файла без имени человека и без машины — это тоже ответ на
          «а не отправлю ли я лишнее». */}
      <Text className={styles.mono}>
        {`архив: ${zip}`}
      </Text>
      <ul className={styles.list}>
        {built.manifest.parts.map((part) => (
          <li key={part.name}>
            <Text className={styles.muted}>{`${part.name}: ${part.about} (${part.size})`}</Text>
          </li>
        ))}
      </ul>
      <Text className={styles.bad} block>
        {`не положено в архив: ${built.refused.join(", ")} — память для разбора не нужна`}
      </Text>

      {leak ? (
        <Text className={styles.bad} block role="alert">
          в манифесте остались полные пути — отправлять нельзя: сначала вычистить
        </Text>
      ) : (
        <Text className={styles.muted} block>
          проверка перед отправкой: полных путей в манифесте нет
        </Text>
      )}

      <details>
        <summary className={styles.muted}>чего в архиве нет и что можно отправлять</summary>
        <ul className={styles.list}>
          {[...always(), ...neverInside(), ...safeToSend()].map((line) => (
            <li key={line}>
              <Text className={styles.muted}>{line}</Text>
            </li>
          ))}
          {askNotDo().map((line) => (
            <li key={line}>
              <Text className={styles.muted}>{`не делаем: ${line}`}</Text>
            </li>
          ))}
        </ul>
        <Text className={styles.muted} block>
          {withoutFiles()}
        </Text>
        {oneNotDo().map((line) => (
          <Text key={line} className={styles.muted} block>
            {`в ответе: ${line}`}
          </Text>
        ))}
        <Text className={styles.muted} block>
          {`проверяется: ${oneChecks().join("; ")}`}
        </Text>
      </details>

      {/* Ответ поддержки — по состоянию, а не по вежливости. */}
      <div className={styles.row}>
        <Button
          appearance="secondary"
          aria-pressed={caseState.reproduced}
          onClick={() =>
            setCaseState({ answered: 3, canAttach: true, reproduced: !caseState.reproduced })
          }
        >
          {caseState.reproduced ? "у нас не воспроизводится" : "проверили: воспроизводится"}
        </Button>
        <Button
          appearance="secondary"
          aria-pressed={caseState.canAttach}
          onClick={() => setCaseState({ ...caseState, canAttach: !caseState.canAttach })}
        >
          архив приложен
        </Button>
      </div>
      <Text className={styles.muted} block role="status" aria-live="polite">
        {`ответ: ${answer.said}${answer.ask === null ? "" : ` Сейчас нужно одно: ${answer.ask}`}`}
      </Text>
      {answer.done ? (
        <Text className={styles.muted} block>
          переписка не нужна: дело закрывается этим ответом
        </Text>
      ) : null}
    </div>
  );
}
