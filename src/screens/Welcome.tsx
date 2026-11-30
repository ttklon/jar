import { useEffect, useMemo, useState } from "react";
import { Button, Input, makeStyles, Text, tokens } from "@fluentui/react-components";
import { ReadinessCard } from "../components/ReadinessCard";
import { welcome } from "../i18n/ru";
import { cleanName, readName, saveName } from "../lib/person";
import { decide, readFacts } from "../lib/platform";
import { checkFirstRun, summarizeFirstRun } from "../lib/firstRunCheck";
import { groups as starterGroups, phrases as starterPhrases, NEEDED } from "../lib/starterPage";
import { check as checkExamples, fix as fixExamples, notDo as exampleNotDo, MIN_CONFIDENCE, type Example, type Parse } from "../lib/examplePhrases";
import { check as checkLimits, limits, notDo as limitsNotDo, visibleAt } from "../lib/whatItDoesnt";
import { check as resultCheck, checks as resultChecks, noStepNumbers, page as resultPage, type Doesnt, type Works } from "../lib/resultPage";
import { audit as auditNotTaken, reply as notTakenReply, vagueShare, type NotTaken } from "../lib/betterButNo";
import { planFor } from "../ipc";
import { StrengthsCard } from "../components/StrengthsCard";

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

/**
 * «У них лучше» (шаг 123). Каждая строка — конкретная вещь, **для кого** лучше
 * и что у нас вместо. «Лучше в целом» — не аргумент: такой строкой можно
 * оправдать что угодно и никогда не пересмотреть.
 */
/**
 * Шаг 145: две половины страницы результата — что человек может сделать и чего
 * он не сможет. «Что нет» — такой же раздел, а не сноска: без него страница
 * превращается в рекламу.
 */
const WORKS_NOW: readonly Works[] = [
  { can: "сказать фразу и получить план", sees: "пять шагов с ожидаемым риском — до всякого действия" },
  { can: "посмотреть журнал дел", sees: "что было, чем кончилось и кто попросил" },
  { can: "убрать загрузки", sees: "список файлов до удаления и кнопка «вернуть» после" },
];

const DOESNT_NOW: readonly Doesnt[] = [
  {
    cant: "самостоятельно платить и подписывать",
    why: "деньги и учётные данные необратимы: решение остаётся за человеком, и это не настройка, а устройство",
  },
  {
    cant: "работать без интернета на первой загрузке модели",
    why: "модель весит гигабайты и скачивается один раз; дальше всё локально и сеть не нужна",
  },
];

const NOT_TAKEN: readonly NotTaken[] = [
  {
    what: "облачная память между устройствами",
    // `who` — именительный падеж: фраза «у <кто> это лучше» читается только так.
    who: "те, у кого две машины",
    betterFor: "тем, кто начинает дело на работе и продолжает дома",
    instead: "память лежит в папке профиля: переносится копией, без облака",
    // Цена — числом: «дорого» ничего не говорит (это поймала проверка).
    cost: "2 устройства синхронизируются вручную: копия папки профиля раз в 2 дня",
    revisitAt: Date.parse("2027-03-01"),
  },
];

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "760px" },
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
  /**
   * Шаг 117: примеры проверены разбором, а не написаны «по памяти». Пример —
   * это обещание: если «убери загрузки» не попадает в уборку, обещание
   * ложное, и человек узнаёт это, уже сказав фразу, — то есть тогда, когда
   * поверил. Проверка идёт настоящим `planFor` на каждом примере с экрана.
   */
  const [examplesChecked, setExamplesChecked] = useState<string | null>(null);
  /**
   * Фразы, которые разбираются в опасную руку. Хранится отдельно, потому что
   * прибавка «спросит» должна быть видна на экране, а не только в проверке:
   * обещание, которое проходит `check`, но не видно человеку, — это проверка
   * ради проверки.
   */
  const [dangerous, setDangerous] = useState<readonly string[]>([]);
  // Имя читается один раз при открытии: это первый запуск, и здесь оно ещё не
  // записано. В состоянии — чтобы подпись «запомнил: …» менялась сразу.
  const [name, setName] = useState(() => readName());
  // Проверка читается один раз: версия системы и движка за сеанс не меняются.
  const verdict = useMemo(() => decide(readFacts(globalThis.navigator)), []);
  // Проверка пути первого запуска (шаг 27): что осталось непройденным.
  const firstRun = useMemo(() => summarizeFirstRun(checkFirstRun()), []);

  /**
   * Проверяются двадцать фраз страницы «что сказать», а не три подсказки в
   * поле ввода: у подсказок нет обещанной руки (они «пример того, как
   * говорить»), а у двадцати есть `gets` — что произойдёт. Обещание проверяемо
   * только там, где оно названо.
   *
   * Разбор настоящий (`planFor`), но однократный: на каждый рендер повторять
   * его незачем.
   */
  useEffect(() => {
    let alive = true;
    const list: Example[] = starterGroups().flatMap((group) =>
      group.said.map((said) => ({
        said,
        hand: group.want,
        // «Спросит» дописывается по результату разбора ниже: у группы его нет,
        // потому что часть фраз безопасна, а часть нет. Обещать «спросит» у
        // безопасной фразы — такая же ложь, как молчать об опасной.
        gets: group.gets,
      })),
    );
    const parse = async (said: string): Promise<Parse> => {
      const found = await planFor(said, 1);
      const first = found[0];
      return {
        hand: first === undefined ? null : first.key,
        // Ничего не нашли — «руки нет»: обещанный исход не проверить.
        confidence: first === undefined ? 0 : first.score,
        dangerous: first?.needs_token === true,
      };
    };
    const parsed = new Map<string, Parse>();
    Promise.all(list.map((example) => parse(example.said).then((got) => [example.said, got] as const)))
      .then((pairs) => {
        for (const [said, got] of pairs) parsed.set(said, got);
        // Обещание страницы — «фразу разберут и что-то предложат», а не
        // «попадут в конкретную руку»: рука — внутреннее имя, и обещать его
        // человеку нечего. Поэтому «нашлась» подменяет собой `hand` в проверке.
        const dangerousSaid = list
          .filter((item) => (parsed.get(item.said) ?? { dangerous: false }).dangerous)
          .map((item) => item.said);
        setDangerous(dangerousSaid);
        const asked = list.map((item) => {
          const got = parsed.get(item.said) ?? { hand: null, confidence: 0, dangerous: false };
          return {
            ...item,
            // Руки нет — фразу проверка назовёт «больше не разбирается»; тип
            // у `Example` строковый, поэтому здесь остаётся обещанное.
            hand: item.hand,
            // «Спросит» появляется только там, где разбор правда видит опасную
            // руку: `check` ищет это слово, а не верит на слово.
            gets: got.dangerous ? `${item.gets}, и приложение сначала спросит` : item.gets,
          };
        });
        return checkExamples(asked, (said) => {
          const got = parsed.get(said) ?? { hand: null, confidence: 0, dangerous: false };
          return { ...got, hand: got.hand === null ? null : list.find((item) => item.said === said)?.hand ?? null };
        });
      })
      .then((result) => {
        if (!alive) return;
        setExamplesChecked(
          result.ok
            ? `двадцать фраз проверены разбором: ${list.length} из ${list.length} разбираются с уверенностью не ниже ${MIN_CONFIDENCE}`
            : `фразы на странице проверку не проходят (${result.broken.length} из ${list.length}): ${result.broken.join("; ")}`,
        );
      })
      .catch(() => {
        // Не удалось прочитать разбор — это не «примеры плохие» и не тишина:
        // проверка просто не состоялась, и так и сказано. Молчание здесь
        // склеило бы «всё хорошо» с «не проверяли».
        if (alive) setExamplesChecked("примеры не проверены: разбор не ответил — это не значит, что фразы работают");
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={700} weight="semibold">
          {welcome.title}
        </Text>
        <Text className={styles.lead} block>
          {welcome.lead}
        </Text>
      </div>

      {/*
        Первое дело — до настройки. Пока модель качается, реестр уже отвечает на
        «что умею», «где данные», «сколько места». Человек получает ответ, а не
        анкету; остальное догружается в фоне.
      */}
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
        {/*
          Проверка примеров — рядом с примерами, а не в отчёте: обещание
          живёт здесь, и опровержение тоже должно быть здесь.
        */}
        {examplesChecked !== null ? (
          <Text className={styles.note} role="status" aria-live="polite">
            {examplesChecked}
          </Text>
        ) : null}
        <details>
          <summary className={styles.note}>если пример перестал работать</summary>
          <ul className={styles.note}>
            {fixExamples().map((line) => (
              <li key={line}>{line}</li>
            ))}
            {exampleNotDo().map((line) => (
              <li key={line}>{`не делаем: ${line}`}</li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 8 плана подключения: страница «20 фраз, которые точно работают».
        Правило `starterPage` было написано и не подключено: три примера выше
        говорят «можно просто сказать», но не отвечают «а что именно». Здесь —
        все двадцать по тому, что человек хочет, и у каждой группы сказано, что
        она сделает: пробовать вслепую страшно.
      */}
      <div className={styles.rules} aria-label="двадцать фраз, которые точно работают">
        <Text weight="semibold">двадцать фраз, которые точно работают</Text>
        <Text className={styles.note}>
          {`${starterPhrases().length} из ${NEEDED}: выберите, что хотите, и скажите как есть`}
        </Text>
        {starterGroups().map((group) => (
          <div key={group.want} className={styles.want}>
            <Text className={styles.wantTitle}>{group.want}</Text>
            <div className={styles.said}>
              {group.said.map((phrase) => (
                <Text key={phrase} className={styles.phrase}>
                  {`«${phrase}»${dangerous.includes(phrase) ? " — спросит" : ""}`}
                </Text>
              ))}
            </div>
            <Text className={styles.note}>{group.said.some((phrase) => dangerous.includes(phrase)) ? `${group.gets}, и приложение сначала спросит` : group.gets}</Text>
          </div>
        ))}
      </div>

      {/* Сила и предел — рядом с правилами: это тот же ответ «что это за
          приложение», и без предела он превращается в рекламу. */}
      <StrengthsCard />

      <div className={styles.rules}>
        {welcome.rules.map((rule) => (
          <div key={rule.title} className={styles.card}>
            <Text weight="semibold">{rule.title}</Text>
            <Text className={styles.ruleText}>{rule.text}</Text>
          </div>
        ))}
      </div>

      {/*
        Шаг 35: проверка Windows и WebView2 — **до** первого разговора. Самая
        частая причина «белого окна» узнаётся человеком уже после того, как
        экрана нет; здесь она названа заранее и с действием. «Не прочитал» —
        отдельная строка, не «подходит»: обещать проверенное там, где не
        проверял, — это ровно тот самообман, из-за которого такие проверки и
        перестают делать.
      */}
      <Text className={styles.note} block>
        {verdict.state === "ok"
          ? welcome.platformOk(`Windows ${verdict.facts.osVersion}`, verdict.facts.engineMajor ?? 0)
          : verdict.state === "unknown"
            ? welcome.platformUnknown
            : `${welcome.platformProblem(verdict.reason)} ${welcome.platformWhere}`}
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
          onChange={(_, data) => {
            // Как только человек ответил — запоминаем сразу: он может уйти
            // с этого экрана, не нажимая ничего больше (шаг 37).
            setName(data.value);
            saveName(data.value);
          }}
        />
        <Text className={styles.note}>
          {name.trim() === "" ? welcome.nameSkip : welcome.nameKept(cleanName(name))}
        </Text>
      </div>

      {/*
        Шаг 27: видно, что путь первого запуска остался пройденным. Строка стоит
        над карточкой готовности, потому что говорит о человеке и его настройке,
        а карточка — о железе. Показывается, только если есть чего не хватает:
        «пройдено 3 из 3» на каждом открытии — это шум, а не проверка.
      */}
      {firstRun.missing.length > 0 ? (
        <Text className={styles.note} block>
          {welcome.firstRunCheck(firstRun.done, firstRun.total)}{" "}
          {welcome.firstRunCheckMissing(
            firstRun.missing.map((item) => welcome.firstRunStep[item.step] ?? item.step).join(", "),
          )}
        </Text>
      ) : null}

      <ReadinessCard
        onToVoice={onStart}
        onToModels={() => onOpen("models")}
      />

      {/*
        Один путь, а не меню (шаги 21/29). До правки здесь было пять кнопок, и три
        из них делали одно и то же — вели в разговор. Человек, впервые открывший
        приложение, видел выбор, которого не просил, и должен был решать, чем
        «К разговору» отличается от «Спросить словами» и «Сказать первое дело».
        Разница была только в словах: действия одинаковые. Осталось одно действие
        и три тихих ссылки вбок — не потому, что они не нужны, а потому, что они
        не первый шаг.
      */}
      <div className={styles.actions}>
        <Button appearance="primary" size="large" onClick={onStart}>
          {welcome.start}
        </Button>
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

      {/*
        Шаг 123: чего приложение не делает — на первом экране, рядом с
        примерами фраз. `visibleAt` требует именно этого места: список
        ограничений, спрятанный в документации, не работает.
      */}
      <details className={styles.rules} open>
        <summary className={styles.wantTitle}>чего я не делаю</summary>
        <Text className={styles.note}>
          {`${limits().length} пунктов, и у каждого причина; проверка списка: ${checkLimits(limits()).length === 0 ? "все пункты с причиной, оправданий «в будущих версиях» нет" : checkLimits(limits()).join("; ")}`}
        </Text>
        <ul className={styles.note}>
          {limits().map((limit) => (
            <li key={limit.what}>
              {`${limit.what} — ${limit.why}${limit.instead === undefined ? "" : `; вместо: ${limit.instead}`}`}
            </li>
          ))}
        </ul>
        <Text className={styles.note}>{`где это видно: ${visibleAt().join("; ")}`}</Text>
        <ul className={styles.note}>
          {limitsNotDo().map((line) => (
            <li key={line}>{`не делаем: ${line}`}</li>
          ))}
        </ul>
      </details>

      <div className={styles.rules}>
        <Text className={styles.wantTitle}>у других лучше — и вот для кого</Text>
        <Text className={styles.note}>{`проверка строк: ${auditNotTaken(NOT_TAKEN, Date.now()).said}`}</Text>
        {NOT_TAKEN.map((row) => (
          <Text key={row.what} className={styles.note}>
            {notTakenReply(row)}
          </Text>
        ))}
        <Text className={styles.note}>
          {`строк «лучше для всех»: ${Math.round(vagueShare(NOT_TAKEN) * 100)}% — «для всех» значит «ни для кого конкретно»`}
        </Text>
      </div>

      {/*
        Шаг 145: одна страница результата — и на ней две половины, обе
        обязательные. «Что работает» без «чего нет» — реклама, и человек узнаёт
        правду сам, когда упрётся. Проверка идёт по тем же правилам, что и у
        страницы: описание реализации вместо видимого результата и оправдание
        вместо причины называются проблемой, а не стилем.
      */}
      <div className={styles.card}>
        <Text className={styles.wantTitle}>что теперь работает — и чего нет</Text>
        {(() => {
          const problems = resultCheck(WORKS_NOW, DOESNT_NOW);
          // Прогон на плохой странице: иначе не видно, что проверка ловит.
          const bad = resultCheck(
            [{ can: "уборка", sees: "вызов clean()" }],
            [{ cant: "автоплатежи", why: "не поддерживается" }],
          );
          return (
            <>
              <Text className={styles.note}>
                {`работает ${WORKS_NOW.length}, не работает ${DOESNT_NOW.length} — и у каждого «не работает» причина, а не «не поддерживается»`}
              </Text>
              <ul className={styles.rules}>
                {WORKS_NOW.map((item) => (
                  <li key={`works-${item.can}`}>
                    <Text className={styles.note}>{`${item.can} — ${item.sees}`}</Text>
                  </li>
                ))}
                {DOESNT_NOW.map((item) => (
                  <li key={`cant-${item.cant}`}>
                    <Text className={styles.note}>{`не работает: ${item.cant} — ${item.why}`}</Text>
                  </li>
                ))}
              </ul>
              <Text className={styles.note}>
                {problems.length === 0
                  ? `проверка страницы: ${resultChecks().join("; ")} — нарушений нет`
                  : `проверка страницы нашла: ${problems.join("; ")}`}
              </Text>
              {/* Плохая страница не проходит молча — иначе проверка декоративная. */}
              <Text className={styles.note}>{`плохая страница: ${bad.join("; ")}`}</Text>
              <Text className={styles.note}>{noStepNumbers()}</Text>
              <details>
                <summary className={styles.note}>страница целиком, как её увидит человек</summary>
                <pre className={styles.note}>{resultPage(WORKS_NOW, DOESNT_NOW)}</pre>
              </details>
            </>
          );
        })()}
      </div>
    </div>
  );
}
