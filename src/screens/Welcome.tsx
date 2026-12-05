import { useId, useState } from "react";
import { Button, Input, makeStyles, Text, tokens } from "@fluentui/react-components";
import { ReadinessCard } from "../components/ReadinessCard";
import { welcome } from "../i18n/ru";
import { cleanName, readName, saveName } from "../lib/person";
import { checkFirstRun, summarizeFirstRun, type StepVerdict } from "../lib/firstRunCheck";
import { groups as starterGroups, phrases as starterPhrases } from "../lib/starterPage";
import { limits } from "../lib/whatItDoesnt";

/**
 * Экран знакомства — то, что человек видит при первом запуске.
 *
 * Карточка готовности читает реальные состояния и называет только то, чего не хватает;
 * скачивание и запуск — только по явной кнопке на карточке, а не сами. Так первый экран
 * не может стать первым неожиданным действием.
 *
 * Оговорка про браузер стоит на экране, а не в документации: в браузере приложение
 * показывает состав и политику, но ничего не выполняет, и человек должен узнать это
 * здесь, а не из упавшей кнопки.
 */

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "24px", maxWidth: "820px", margin: "0 auto", paddingTop: "32px" },
  hero: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "36px", borderRadius: "24px", backgroundColor: tokens.colorNeutralBackground2, border: `1px solid ${tokens.colorNeutralStroke2}` },
  eyebrow: { color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase200 },
  more: { padding: "18px 20px", borderRadius: "16px", border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2 },
  moreContent: { display: "flex", flexDirection: "column", gap: "20px", paddingTop: "20px" },
  // Фраза — главное на первом экране: человек должен увидеть, что можно просто
  // сказать, а не изучать карточки. Поэтому она стоит выше правил.
  firstPhrase: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "10px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  phrase: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase300,
    color: tokens.colorNeutralForeground1,
  },
  lead: { color: tokens.colorNeutralForeground2, lineHeight: tokens.lineHeightBase300 },
  rules: { display: "flex", flexDirection: "column", gap: "12px" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  ruleText: { color: tokens.colorNeutralForeground2 },
  // Двадцать фраз — списком по группам, а не простынёй: человек ищет «то, что
  // хочет», а не читает двадцать строк подряд.
  want: { display: "flex", flexDirection: "column", gap: "2px" },
  wantTitle: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
  said: { display: "flex", flexWrap: "wrap", gap: "8px" },
  actions: { display: "flex", flexWrap: "wrap", gap: "8px" },
  note: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  sideways: { display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" },
  nameCard: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    maxWidth: "320px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
});

export type WelcomeTarget = "ask" | "catalog" | "journal" | "models";

export function Welcome({
  source,
  onStart,
  onOpen,
}: {
  source: string;
  onStart: () => void;
  onOpen: (target: WelcomeTarget) => void;
}) {
  const styles = useStyles();
  // Введённое имя остаётся в поле даже при отказе хранилища, чтобы можно было повторить.
  const [name, setName] = useState(() => readName());
  const [nameSaveFailed, setNameSaveFailed] = useState(false);
  const nameStatusId = useId();
  // Это снимок отметок, а не подтверждение выполненных действий.
  const [firstRunVerdicts, setFirstRunVerdicts] = useState<StepVerdict[]>(() => checkFirstRun());
  const refreshFirstRun = () => setFirstRunVerdicts(checkFirstRun());
  const persistName = (value: string) => {
    setNameSaveFailed(!saveName(value));
    refreshFirstRun();
  };
  const firstRun = summarizeFirstRun(firstRunVerdicts);
  const missing = firstRun.missing.filter((item) => item.state === "not-done");
  const unknown = firstRun.missing.filter((item) => item.state === "unknown");
  const describeSteps = (items: StepVerdict[]) => items.map((item) => welcome.firstRunStep[item.step] ?? item.step).join(", ");

  return (
    <div className={styles.root}>
      <div className={styles.hero}>
        <Text className={styles.eyebrow}>ZSHELPER · ПРЕДВАРИТЕЛЬНАЯ ВЕРСИЯ</Text>
        <Text as="h1" size={800} weight="semibold">Знакомство</Text>
        <Text className={styles.lead} block>
          Напишите или скажите, что вам нужно. Помощник покажет, что может предложить, и попросит подтверждение перед важными изменениями.
        </Text>
        <Text className={styles.note} block>Это проверочная версия: не все запросы и действия поддерживаются.</Text>
        <Button appearance="primary" size="large" onClick={onStart}>{welcome.start}</Button>
      </div>
      <ReadinessCard compact onToVoice={onStart} onToModels={() => onOpen("models")} />
      <details className={styles.more}>
        <summary>Подробнее о возможностях и настройке</summary>
        <div className={styles.moreContent}>
      <div className={styles.firstPhrase}>
        <Text weight="semibold">{welcome.firstPhraseTitle}</Text>
        {/* Пример фразы, а не вторая кнопка «начать»: два входа в одно действие
            заставляли выбором там, где его быть не должно (шаги 21/29). */}
        {/* Шаг 31: три примера вместо одного — вопрос, дело, поиск. Пустое
            поле без примеров человек читает как «надо знать, что говорить». */}
        <Text className={styles.note}>{welcome.firstPhraseHint}</Text>
        {welcome.firstPhraseExamples.map((example) => (
          <Text key={example} className={styles.phrase}>«{example}»</Text>
        ))}
      </div>

      <details className={styles.rules}>
        <summary>Примеры запросов</summary>
        <Text className={styles.note}>
          {`${starterPhrases().length} примеров для ориентира, не проверка выполнения. Разбор может ошибиться или отказаться; перед действием проверьте предложенный план и его последствия.`}
        </Text>
        {starterGroups().map((group) => (
          <div key={group.want} className={styles.want}>
            <Text className={styles.wantTitle}>{group.want}</Text>
            <div className={styles.said}>
              {group.said.map((phrase) => (
                <Text key={phrase} className={styles.phrase}>{`«${phrase}»`}</Text>
              ))}
            </div>
          </div>
        ))}
      </details>

      <div className={styles.rules}>
        {welcome.rules.map((rule) => (
          <div key={rule.title} className={styles.card}>
            <Text weight="semibold">{rule.title}</Text>
            <Text className={styles.ruleText}>{rule.text}</Text>
          </div>
        ))}
      </div>

      <Text className={styles.note} block>
        Этот экран не проверяет совместимость Windows, наличие или версию WebView2. Открытое окно не подтверждает работу микрофона и речи.
      </Text>

      {/* Шаг 37: один вопрос за весь первый запуск. Стоит выше карточки, потому
          что это про человека, а не про железо, — и потому что ответ на него
          ничего не блокирует. */}
      <div className={styles.nameCard}>
        <Text weight="semibold">{welcome.nameAsk}</Text>
        <Input
          value={name}
          aria-label={welcome.nameAsk}
          placeholder={welcome.namePlaceholder}
          aria-describedby={nameStatusId}
          onChange={(_, data) => {
            // Как только человек ответил — запоминаем сразу: он может уйти
            // с этого экрана, не нажимая ничего больше (шаг 37).
            setName(data.value);
            persistName(data.value);
          }}
        />
        <Text id={nameStatusId} className={styles.note} role="status" aria-live="polite">
          {nameSaveFailed
            ? "Не удалось подтвердить сохранение имени. Предыдущее имя или часть изменений могли остаться в хранилище. Попробуйте ещё раз."
            : name.trim() === "" ? welcome.nameSkip : welcome.nameKept(cleanName(name))}
        </Text>
        {nameSaveFailed ? (
          <Button size="small" onClick={() => persistName(name)}>Повторить сохранение имени</Button>
        ) : null}
      </div>

      <div className={styles.note} aria-live="polite">
        <Text block>{welcome.firstRunCheck(firstRun.done, firstRun.total)}</Text>
        {missing.length > 0 ? <Text block>{welcome.firstRunCheckMissing(describeSteps(missing))}</Text> : null}
        {unknown.length > 0 ? <Text block>{welcome.firstRunCheckUnknown(describeSteps(unknown))}</Text> : null}
        <Text block>Это снимок отметок, не подтверждение действий или состояния микрофона.</Text>
        <Button size="small" onClick={refreshFirstRun}>Обновить отметки</Button>
      </div>

      <div className={styles.actions}>
        <Text className={styles.note}>{welcome.sideways}</Text>
        <div className={styles.sideways}>
          <Button appearance="transparent" size="small" onClick={() => onOpen("models")}>
            {welcome.setupAI}
          </Button>
          <Button appearance="transparent" size="small" onClick={() => onOpen("catalog")}>
            {welcome.openCatalog}
          </Button>
          <Button appearance="transparent" size="small" onClick={() => onOpen("journal")}>
            {welcome.openJournal}
          </Button>
        </div>
      </div>

      <Text className={styles.note} block>
        {welcome.sourceNote(source)}
      </Text>

      <section className={styles.card} aria-label="Возможности и ограничения">
        <Text as="h2" weight="semibold">Возможности и ограничения</Text>
        <Text className={styles.note}>
          Это ранняя альфа. Экран перечисляет возможности интерфейса, а не подтверждает их работу на вашем устройстве.
        </Text>
        <Text weight="semibold">Что можно открыть</Text>
        <ul className={styles.note}>
          <li>Разговор: ввести запрос и посмотреть предлагаемый ответ или план. Результат зависит от настройки и распознавания.</li>
          <li>Каталог: посмотреть описания действий. Запись в каталоге не гарантирует, что действие можно выполнить.</li>
          <li>История: посмотреть доступные записи; ошибки чтения и неизвестные результаты нужно учитывать отдельно.</li>
          <li>Модели: посмотреть состояние компонентов и доступные действия по их подготовке.</li>
        </ul>
        <Text weight="semibold">Что важно знать</Text>
        <ul className={styles.note}>
          {limits().map((limit) => (
            <li key={limit.what}>{`${limit.what} — ${limit.why}${limit.instead ? `; ${limit.instead}` : ""}`}</li>
          ))}
        </ul>
      </section>
        </div>
      </details>
    </div>
  );
}
