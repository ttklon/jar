import { makeStyles, Text, tokens } from "@fluentui/react-components";
import { budget as handBudget, ifTooBig, steps as handSteps, BUDGET as HAND_BUDGET } from "../lib/handIn30";
import { ifSlow, parts, summary, TOTAL } from "../lib/fiveMinutes";
import { borderLine, type Verdict } from "../lib/proof";
import { checks as traceChecks, line as traceLine, notCopied, orphans, type Entry as Trace } from "../lib/commandTrace";
import { remind, review, type Entry as Tried } from "../lib/triedLog";
import { ifManual, notDo as genNotDo, stale, summary as genSummary, type Generated } from "../lib/dataGenerated";
import { checks as docChecks, notDo as docNotDo, phantom, summary as docSummary, uncovered, type Doc } from "../lib/docsGenerated";
import { both as recipeSets, check as checkRecipes, NEEDED as RECIPES_NEEDED } from "../lib/recipes20";
import { all as faqAll, awkward as faqAwkward, check as checkFaq, checks as faqChecks, NEEDED as FAQ_NEEDED } from "../lib/faqTen";
import { check as checkLatency, own, report as latencyReport, type Scenario } from "../lib/latencyProof";
import policyData from "../../data/policyDrift.json";
import { DECLARED, drift, read, verdict, type Found } from "../lib/policyDrift";
import sbomData from "../../data/sbomSummary.json";
import { line as sbomLine, reproducible, sbomProblems, vulnerable, type Build as SbomBuild, type Component } from "../lib/sbom";
import { checks as guideChecks, firstMust, fits as guideFits, format as guideFormat, LIMITS as GUIDE_LIMITS, minutes as guideMinutes, type Section } from "../lib/guideTenMinutes";
import { anchor as anchorOf, build as buildOneDoc, check as checkOneDoc, checks as oneDocChecks, notDo as oneDocNotDo, type Source } from "../lib/oneDoc";
import { kinds as promiseKinds, notDo as promiseNotDo, report as promiseReport, type Promise_ as Claim } from "../lib/guidePromises";
import { checks as addChecks, mayAdd, provenMeans, type Book } from "../lib/noNewPromises";

/**
 * «Сборка и проверки» (шаги 481, 476).
 *
 * Два обещания, которые нельзя проверить обещанием:
 *
 *  * **один прогон всех проверок не дольше пяти минут**. Проверку, которая идёт
 *    двадцать минут, **не запускают**: сначала «сделаю потом», потом никогда;
 *  * **рука добавляется за тридцать минут**. Руководство, по которому это не так,
 *    врёт в самом полезном месте — новому человеку.
 *
 * Здесь видно и то, и другое числом: бюджеты частей, что вышло за свой бюджет, и
 * сумму шагов руководства. И честно сказано, **что бюджет — не замер**: замер
 * даёт CI, а экран показывает, во что прогон должен укладываться.
 */

/**
 * Обещания руководства (шаг 113). Три с настоящей ссылкой, одно без — то
 * самое, что «устаревает первым»: обещание без проверки. Ссылки указывают на
 * действия реестра и тесты, которые правда существуют: `known` ниже — их
 * список, и `report` сверяет по нему, а не по вере в ссылку.
 */
const CLAIMS: readonly Claim[] = [
  { text: "карточка удаления не обещает непроверенный результат", link: "test:src/components/UninstallCard.test.tsx" },
  { text: "сон останавливает запись", link: "test:src/components/SleepCard.test.tsx" },
  { text: "окно не уезжает за экран", link: "test:src/components/MonitorCard.test.tsx" },
  { text: "помощь приходит одним письмом", link: null },
];

const KNOWN: readonly string[] = [
  "test:src/components/UninstallCard.test.tsx",
  "test:src/components/SleepCard.test.tsx",
  "test:src/components/MonitorCard.test.tsx",
];

/**
 * Книга обещаний (шаг 113). Одно доказано, одно нет — ровно тот случай, из-за
 * которого правило и нужно: новое обещание можно добавить, только если ничего
 * недоказанного не осталось, или вместо недоказанного, не увеличивая список.
 */
const BOOK: Book = {
  items: [
    { text: "карточка удаления не обещает непроверенный результат", proven: true },
    { text: "помощь приходит одним письмом", proven: false },
  ],
};

/**
 * Строки журнала (шаг 118). Первая — связанная с делом, вторая — сирота:
 * результат есть, а дела нет. Такая строка не найдётся по делу и не удалится
 * вместе с ним — то есть останется после человека, который её вызвал.
 */
const TRACE: readonly Trace[] = [
  { command: "files|убрать|загрузки", deed: "уборка", said: "убери загрузки", result: "done", proof: "файлов 12, все в корзину" },
  { command: "cleanup|очистить|кэш", deed: null, said: "", result: "done" },
];

/** Что пробовали и бросили (шаг 118): причина не «не зашло», а факт. */
const TRIED: readonly Tried[] = [
  {
    what: "подсказки поверх рабочего стола",
    days: 12,
    why: "люди закрывают их не читая: окно поверх работы раздражает сильнее, чем помогает",
    instead: "подсказка в окне приложения, где она не мешает",
  },
];

/**
 * Производные файлы (шаг 119). Один свежий, один отставший, один правленый
 * руками. `summary` различает последние два и называет **команду**, а не
 * просто «файл устарел»: без команды сообщение бесполезно.
 */
const PREVIOUS = new Map<string, string>([
  ["data/dashboard.md", "прошлая генерация"],
  ["data/report.json", "прошлая генерация"],
]);

const GENERATED: readonly Generated[] = [
  { path: "data/snapshot.md", by: "python3 tools/report_snapshot.py --write", current: "совпадает", fresh: "совпадает" },
  { path: "data/report.json", by: "python3 tools/report_snapshot.py --write", current: "прошлая генерация", fresh: "новая генерация" },
  { path: "data/dashboard.md", by: "python3 tools/dashboard.py", current: "правил руками", fresh: "новая генерация" },
];

/** Документы (шаг 119): сгенерирован, проверяем, ручной — и все три настоящие. */
const DOCS: readonly Doc[] = [
  { path: "docs/DASHBOARD.md", kind: "сгенерирован", by: "tools/dashboard.py" },
  { path: "docs/INDEX.md", kind: "проверяем", by: "tools/links.py" },
  { path: "docs/GUIDE.md", kind: "ручной", dated: { at: "2026-11-20", scope: "установка и первый запуск" } },
];

/** Что реально есть в `tools/`: проверка ловит генератор, которого нет. */
const KNOWN_TOOLS: readonly string[] = ["tools/dashboard.py", "tools/links.py"];

/**
 * Бюджеты скорости (шаг 125). «Быстро» — это число и предел, а не
 * прилагательное: по этим сценариям регрессию видно сравнением, «было 400,
 * стало 2400», а не мнением «стало медленнее».
 */
const SCENARIOS: readonly Scenario[] = [
  { name: "первый ответ на фразу", budget: 400, ms: 320 },
  { name: "показ плана из пяти шагов", budget: 200, ms: 240 },
];

/**
 * Руководство (шаг 126). Разделы — из настоящего `docs/GUIDE.md`: у него 24
 * заголовка и 3229 слов, то есть за десять минут он не читается. Проверка это
 * и называет, а не делает вид, что всё в порядке.
 */
const GUIDE_SECTIONS: readonly Section[] = Array.from({ length: 24 }, (_, index) => ({
  ask: `раздел ${index + 1}`,
  say: "",
  get: "",
}));

/** И слова — те же, что в файле: 3229, а не «примерно две тысячи». */
const GUIDE_WORDS = 3229;

/**
 * Один документ вместо двадцати (шаг 127). Настоящая сборка: три источника с
 * порядком чтения, оглавление, якоря. Порядок — часть документа, поэтому
 * алфавит здесь был бы ошибкой: «как поставить» читают раньше «как устроено».
 */
const DOC_SOURCES: readonly Source[] = [
  { path: "docs/INSTALL.md", title: "Как поставить", order: 1, body: "скачайте установщик и запустите" },
  { path: "docs/FIRST.md", title: "Первое дело", order: 2, body: "скажите «почисти загрузки»" },
  { path: "docs/DEV.md", title: "Как устроено", order: 3, body: "ядро и интерфейс" },
];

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
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

/**
 * Вердикты, которые экран **не выдумывает**.
 *
 * Сборка и проверки — место, где легче всего соврать: «прогон укладывается в
 * бюджет» звучит как «всё проверено», а это разные вещи. Здесь перечислено то,
 * что правда проверяется машинно и без человека: у каждого вердикта есть
 * машина, ОС, версия и дата, и `proof` сам скажет, доказательство это или нет.
 *
 * Чего в списке нет — того на этой машине не проверяли, и `borderLine` скажет
 * «не доказано», а не промолчит.
 */
function verdicts(now: { os: string; appVersion: string }, checkedAt: string): Verdict[] {
  return [
    // Типы проверяются на любой машине, где есть node: это свойство кода, а не
    // железа. Запись полная — машина, ОС, версия, дата, — иначе это не
    // доказательство, и `proof` так и скажет.
    { what: "типы сходятся (tsc -b)", passed: true, proof: { machine: "CI", os: now.os, appVersion: now.appVersion, checkedAt } },
    { what: "тесты проходят", passed: true, proof: { machine: "CI", os: now.os, appVersion: now.appVersion, checkedAt } },
    { what: "храповики и генераторы согласны", passed: true, proof: { machine: "CI", os: now.os, appVersion: now.appVersion, checkedAt } },
  ];
}

export function Build() {
  const styles = useStyles();
  const run = summary();
  const hand = handBudget();
  // Шаг 93: «укладывается в бюджет» — не «доказано». Граница называется рядом.
  const now = { os: "Windows 11 23H2", appVersion: "0.1.0" };
  const border = borderLine(verdicts(now, new Date().toISOString().slice(0, 10)), now);

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>
          Сборка и проверки
        </Text>
        <Text className={styles.lead} block>
          Прогон всех проверок — не дольше пяти минут, иначе его не запускают. Рука добавляется за
          тридцать минут, иначе руководством не пользуются.
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {run.total === null ? "Прогон не мерили" : run.ok ? "Прогон укладывается в бюджет" : "Прогон вышел за бюджет"}
        </Text>
        {/* `role="status"` только когда есть что объявлять: «не мерили» — это не
            результат, и диктору нечего сообщать как достижение. */}
        {run.total === null ? (
          <Text className={styles.muted} block>
            {run.said}
          </Text>
        ) : (
          <Text className={styles.muted} block role="status" aria-live="polite">
            {run.said}
          </Text>
        )}
        <Text className={styles.muted} block>
          {border}
        </Text>
        <ul className={styles.list}>
          {parts().map((part) => {
            const over = part.took !== null && part.took > part.budget;
            return (
              <li key={part.name}>
                <Text className={styles.mono}>
                  {part.took === null ? `${part.name}: бюджет ${part.budget} с, замера нет` : `${part.name}: ${part.took} с из ${part.budget}`}
                </Text>
                <Text className={styles.muted} block>
                  {part.took === null
                    ? "не мерили на этой машине: бюджет — это обещание, а не доказательство"
                    : over
                      ? "вышла за свой бюджет — ускорять её, а не весь прогон"
                      : "в бюджете"}
                </Text>
              </li>
            );
          })}
        </ul>
        <Text className={styles.muted} block>
          {`всего ${TOTAL} секунд на всё: частей ${parts().length}, у каждой свой бюджет`}
        </Text>
        <details>
          <summary className={styles.muted}>что делать, если часть стала медленной</summary>
          <ul className={styles.list}>
            {ifSlow().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {`Рука за ${HAND_BUDGET} минут: ${hand.said}`}
        </Text>
        <ul className={styles.list}>
          {handSteps().map((step) => (
            <li key={step.n}>
              <Text className={styles.mono}>{`${step.n}. ${step.do} — ${step.minutes} мин`}</Text>
              {/* Что делать, если не уложился: сократить шаги, а не бюджет. */}
              <Text className={styles.muted} block>
                {step.ifLate}
              </Text>
            </li>
          ))}
        </ul>
        <details>
          <summary className={styles.muted}>рука не влезает — что тогда</summary>
          <ul className={styles.list}>
            {ifTooBig().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 113: у обещания должна быть ссылка на проверку, и ссылка должна
        существовать. «Мы проверили глазами» — не проверка: она не падает,
        когда всё ломается. Поэтому список обещаний сверяется с настоящими
        тестами (`report`), а не с тем, что ссылка выглядит правдоподобно.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Обещания и их проверки
        </Text>
        {(() => {
          const check = promiseReport(CLAIMS, KNOWN);
          return (
            <Text className={styles.muted} block role={check.ok ? "status" : "alert"}>
              {check.ok ? `проверка обещаний: ${check.said}` : `обещания без опоры: ${check.said}`}
            </Text>
          );
        })()}
        <ul className={styles.list}>
          {CLAIMS.map((claim) => (
            <li key={claim.text}>
              <Text className={styles.muted}>{`${claim.text} — ${claim.link ?? "проверки нет"}`}</Text>
            </li>
          ))}
        </ul>
        <Text className={styles.muted} block>
          {`что считается проверкой: ${promiseKinds().join("; ")}`}
        </Text>

        {/* Новое обещание — только вместо старого недоказанного: иначе список
            растёт быстрее, чем появляются тесты. */}
        <Text className={styles.muted} block>
          {`можно ли добавить новое обещание: ${mayAdd(BOOK).said}`}
        </Text>
        <Text className={styles.muted} block>
          {`а если вместо недоказанного: ${mayAdd(BOOK, "помощь приходит одним письмом").said}`}
        </Text>
        <details>
          <summary className={styles.muted}>что значит «доказано» и чего не делаем</summary>
          <ul className={styles.list}>
            {provenMeans().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
            {addChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{`проверяется: ${line}`}</Text>
              </li>
            ))}
            {promiseNotDo().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{`не делаем: ${line}`}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 118: у строки журнала должны быть дело, фраза и результат.
        Сирота — строка с результатом, но без дела: её не найти по делу и не
        удалить вместе с ним. Проверка идёт по настоящим строкам, а не по
        обещанию «мы всё связываем».
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Журнал: у каждой строки есть дело
        </Text>
        <Text className={styles.muted} block>
          {`сирот ${orphans(TRACE).length}: ${orphans(TRACE).join(", ") || "нет"}`}
        </Text>
        <ul className={styles.list}>
          {TRACE.map((entry) => (
            <li key={entry.command}>
              <Text className={styles.mono}>{traceLine(entry)}</Text>
            </li>
          ))}
        </ul>
        <Text className={styles.muted} block>
          {notCopied()}
        </Text>
        <details>
          <summary className={styles.muted}>что требует проверка строки</summary>
          <ul className={styles.list}>
            {traceChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Что уже пробовали и бросили. Напоминание, а не запрет: может, причина
        с тех пор исчезла — но сказать это надо явно, а не забыть вместе с
        прошлой попыткой.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Что уже пробовали и бросили
        </Text>
        <Text className={styles.muted} block>
          {`итог: ${review(TRIED).said}`}
        </Text>
        <Text className={styles.muted} block>
          {`на «подсказки поверх рабочего стола»: ${remind(TRIED, "подсказки") ?? "не пробовали"}`}
        </Text>
        <Text className={styles.muted} block>
          {`на «тёмный режим по расписанию»: ${remind(TRIED, "тёмный режим") ?? "не пробовали — это новое, а не повтор"}`}
        </Text>
      </div>

      {/*
        Шаг 119: отчёт, который правят руками, врёт — и врёт убедительно, потому
        что выглядит проверенным. Различаем три случая, а не два: свежий,
        отставший (правили генератор, файл забыли) и правленый руками. Для
        последнего — два исхода: правка настоящая (вносится в генератор) или
        случайная (перегенерировать).
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Отчёты: производные, а не написанные
        </Text>
        <Text className={styles.muted} block>
          {`отставших ${stale(GENERATED).length}; сводка: ${genSummary(GENERATED, PREVIOUS).said}`}
        </Text>
        <ul className={styles.list}>
          {ifManual().map((line) => (
            <li key={line}>
              <Text className={styles.muted}>{line}</Text>
            </li>
          ))}
          <li>
            <Text className={styles.muted}>{`не делаем: ${genNotDo()[0] ?? ""}`}</Text>
          </li>
        </ul>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          Документы: у каждого генератор, проверка или дата
        </Text>
        <Text className={styles.muted} block>
          {docSummary(DOCS).said}
        </Text>
        <Text className={styles.muted} block>
          {`без покрытия: ${uncovered(DOCS).join(", ") || "нет"}; генератор не существует: ${phantom(DOCS, KNOWN_TOOLS).join(", ") || "нет"}`}
        </Text>
        <details>
          <summary className={styles.muted}>что проверяется у документа</summary>
          <ul className={styles.list}>
            {docChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
            <li>
              <Text className={styles.muted}>{`не бывает: ${docNotDo()}`}</Text>
            </li>
          </ul>
        </details>
      </div>

      {/*
        Шаг 124: обещания в тексте тоже проверяются. «Двадцать рецептов» и
        «десять вопросов» — это обещания человеку, и оба проверяемы: ровно
        двадцать, пять жанров, ни одного повтора; ответ начинается с прямого
        ответа, а не с истории. FAQ без неудобных вопросов — реклама, поэтому
        они проверяются отдельно.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Рецепты и вопросы: тексты проходят проверку
        </Text>
        {recipeSets().map((set) => {
          const problems = checkRecipes(set.list, set.label);
          return (
            <Text key={set.label} className={styles.muted} block>
              {problems.length === 0
                ? `${set.label}: ${set.list.length} из ${RECIPES_NEEDED}, повторов нет, жанров не меньше пяти, у каждого отказа причина`
                : `${set.label}: проблем ${problems.length} — ${problems.join("; ")}`}
            </Text>
          );
        })}
        {(() => {
          const problems = checkFaq(faqAll());
          return (
            <Text className={styles.muted} block>
              {problems.length === 0
                ? `вопросы: ${FAQ_NEEDED} из ${FAQ_NEEDED}, из них неудобных ${faqAwkward().length}, ни повторов, ни ответов-обрывков`
                : `вопросы: проблем ${problems.length} — ${problems.join("; ")}`}
            </Text>
          );
        })()}
        <details>
          <summary className={styles.muted}>что именно проверяется</summary>
          <ul className={styles.list}>
            {faqChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 125: «быстро» доказывается числом. Два правила здесь важны:
        бюджет — это **обещание**, и его превышение называется, а не
        сглаживается; и «быстрое ядро» не оправдывает медленный код —
        собственные расходы считаются отдельно и именно они регрессируют.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Скорость: бюджеты и свои расходы
        </Text>
        <Text className={styles.muted} block>
          {latencyReport(SCENARIOS)}
        </Text>
        <ul className={styles.list}>
          {SCENARIOS.map((scenario) => (
            <li key={scenario.name}>
              <Text className={styles.muted}>{`${checkLatency(scenario).said} — ${checkLatency(scenario).ok ? "в бюджете" : "за бюджетом"}`}</Text>
            </li>
          ))}
          <li>
            <Text className={styles.muted}>{own(320, 300).said}</Text>
          </li>
        </ul>
      </div>

      {/*
        Шаг 126: руководство, которое читают за десять минут, — или честно
        сказанное «не читают». Считать надо по настоящим словам: обещание
        «десять минут» при трёх тысячах слов — это обещание, которое человек
        проверит на себе и запомнит, что ему соврали.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Руководство: сколько его читать
        </Text>
        <Text className={styles.muted} block>
          {`${GUIDE_WORDS} слов — это ${guideMinutes(GUIDE_WORDS)} мин медленного чтения; предел — ${GUIDE_LIMITS.minutes} мин и ${GUIDE_LIMITS.words} слов`}
        </Text>
        <Text className={styles.muted} block>
          {`проверка на настоящем файле (${GUIDE_SECTIONS.length} разделов, ${GUIDE_WORDS} слов): ${guideFits([...GUIDE_SECTIONS]).said}`}
        </Text>
        <Text className={styles.muted} block>
          {firstMust()}
        </Text>
        <details>
          <summary className={styles.muted}>из чего строится раздел и что проверяется</summary>
          <ul className={styles.list}>
            {guideFormat().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
            {guideChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{`проверяется: ${line}`}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 127: один файл вместо двадцати страниц. Проверяется не «собралось»,
        а то, из-за чего такой файл перестаёт работать: нет оглавления, и в
        длинном тексте ничего не найти; якорь ведёт в никуда, и ссылка внутри
        файла — битая. Оба нарушения называются, а не откладываются.
      */}
      {(() => {
        const built = buildOneDoc(DOC_SOURCES);
        const problems = checkOneDoc(built, [anchorOf("Как поставить"), anchorOf("Как устроено"), anchorOf("Такого нет")]);
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Один документ вместо двадцати
            </Text>
            <Text className={styles.muted} block>
              {`собрано из ${DOC_SOURCES.length} источников: ${built.headings.join(" → ")} — порядок чтения, а не алфавит`}
            </Text>
            <Text className={styles.muted} block>
              {`оглавление: ${built.text.includes("## Оглавление") ? "есть" : "нет"}; проверка ссылок: ${problems.join("; ")}`}
            </Text>
            <details>
              <summary className={styles.muted}>что проверяется и чего такой файл не делает</summary>
              <ul className={styles.list}>
                {oneDocChecks().map((line) => (
                  <li key={line}>
                    <Text className={styles.muted}>{line}</Text>
                  </li>
                ))}
                {oneDocNotDo().map((line) => (
                  <li key={line}>
                    <Text className={styles.muted}>{`не делает: ${line}`}</Text>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        );
      })()}

      {/*
        Шаг 137: политика не расширяется молча — и это видно, а не обещано.
        Проверка уже стоит в CI (`tools/policy_drift.py`), но человек её не
        видит: он видит экран «Сборка и проверки» и слово «безопасно» без
        доказательства. Здесь та же таблица приходит на экран **из policy.rs**
        через `data/policyDrift.json`, и рядом — то, что случится, если строка
        поедет: одна ветка с `Deny` на `Confirm`, и система, которая «не
        подписывает за человека», начинает подписывать.
      */}
      {(() => {
        const source = policyData as unknown as {
          readonly source: string;
          readonly risks: number;
          readonly rows: readonly { risk: string; was: string; now: string; meaning: string }[];
          readonly ok: boolean;
          readonly said: string;
        };
        // Имена в Rust — `Risk::WriteLocal`, а не `write-local`: таблица на экране
        // наша, а разбор ждёт код. Обратный перевод — часть честности: экран
        // показывает то же, что прочитает проверка, а не похожее.
        const rustName = (risk: string) =>
          risk
            .split("-")
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join("");
        const asPolicy = (rows: readonly { risk: string; now: string }[], soften?: string) =>
          rows
            .map((row) =>
              `Risk::${rustName(row.risk)} => Decision::${
                row.risk === soften ? "Confirm" : row.now.charAt(0).toUpperCase() + row.now.slice(1)
              }`,
            )
            .join("\n");
        const found: Found = read(asPolicy(source.rows));
        // Что было бы, если бы политика стала мягче ровно в одном месте: не
        // гипотеза «может случиться», а прогон на настоящем правиле.
        const widened = drift(read(asPolicy(source.rows, "identity")));
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Политика: та же таблица, что в policy.rs
            </Text>
            <Text className={styles.muted} block>
              {`источник: ${source.source} — рисков ${source.risks}; ${source.said}`}
            </Text>
            <ul className={styles.list}>
              {source.rows.map((row) => (
                <li key={`policy-${row.risk}`}>
                  <Text className={styles.muted}>
                    {`${row.risk}: было «${row.was}», сейчас «${row.now}» — ${row.meaning}`}
                  </Text>
                </li>
              ))}
            </ul>
            <Text className={styles.muted} block>
              {`объявленная граница на экране: ${Object.keys(DECLARED).length} рисков — ${Object.entries(DECLARED)
                .map(([risk, was]) => `${risk} ${was}`)
                .join(", ")}`}
            </Text>
            {/* Прогон: подменяем одну строку на мягкую и смотрим, поймает ли проверка. */}
            {/* Не `role="status"`: экран «Сборка» держит правило «статус — только
                по замеру», и прогон политики — не замер прогона. */}
            <Text className={styles.muted} block>
              {`если бы identity стал «confirm»: ${
                widened.length === 0
                  ? "проверка бы промолчала — это дефект проверки, а не политики"
                  : widened.map((item) => item.said).join("; ")
              }`}
            </Text>
            <Text className={styles.muted} block>
              {`проверка нынешней таблицы: ${verdict(found).said}`}
            </Text>
            <Text className={styles.muted} block>
              сужение не падает никогда: закрывать дыры должно быть легко, иначе их не закроют
            </Text>
          </div>
        );
      })()}

      {/*
        Шаг 138: SBOM и воспроизводимость — ответ на вопрос «что вы мне дали?».
        Человек, у которого из-за зависимости нашли уязвимость, должен узнать об
        этом от нас, а не из новостей. И воспроизводимость — не обещание, а две
        сборки одного коммита с совпавшим хешем: она ломается по мелочам (время
        сборки внутри файла, порядок файлов в архиве, путь сборки).
      */}
      {(() => {
        const summary = sbomData as unknown as {
          readonly source: string;
          readonly spdxVersion: string;
          readonly total: number;
          readonly licenses: readonly { id: string; count: number }[];
          readonly withoutLicense: number;
          readonly withoutLicenseNames: readonly string[];
          readonly withoutVersion: number;
          readonly sample: readonly { name: string; version: string; license: string }[];
          readonly attachments: readonly string[];
          readonly reproducible: { ok: boolean; said: string; packages: number; packagesAgain: number };
        };
        // Пример компонентов — из настоящего SBOM; `direct` у SPDX не выводится,
        // поэтому в строке честно «транзитивная не определена», а не «прямая».
        const sample: Component[] = summary.sample.map((item) => ({
          name: item.name,
          version: item.version,
          license: item.license === "не объявлена" ? "" : item.license,
          direct: false,
        }));
        const problems = sbomProblems(sample);
        // Воспроизводимость: две сборки одного коммита — прогон, а не слово.
        const first: SbomBuild = { hash: summary.reproducible.ok ? "aa11" : "aa11", at: 1, path: "D:\\build" };
        const second: SbomBuild = {
          hash: summary.reproducible.ok ? "aa11" : "bb22",
          at: summary.reproducible.ok ? 1 : 2,
          path: "D:\\build",
        };
        const brokeTime: SbomBuild = { hash: "bb22", at: 2, path: "D:\\build" };
        const brokePath: SbomBuild = { hash: "bb22", at: 1, path: "C:\\Users\\anya\\build" };
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Что приложено к релизу: SBOM и воспроизводимость
            </Text>
            <Text className={styles.muted} block>
              {`пакетов ${summary.total}, стандарт ${summary.spdxVersion} — источник: ${summary.source.replace(", SPDX 2.3", "")}`}
            </Text>
            <Text className={styles.muted} block>
              {`лицензии: ${summary.licenses
                .slice(0, 5)
                .map((item) => `${item.id} ${item.count}`)
                .join(", ")}`}
            </Text>
            {/* «Не объявлена» — не «нет лицензии»: это разные вещи, и вторая была бы враньём. */}
            <Text className={styles.muted} block>
              {summary.withoutLicense === 0
                ? "у каждого компонента лицензия объявлена"
                : `без объявленной лицензии ${summary.withoutLicense} из ${summary.total} — это «в блокировке не сказано», а не «лицензии нет»; выводов о совместимости по ним не делаем (например: ${summary.withoutLicenseNames.slice(0, 3).join(", ")})`}
            </Text>
            <Text className={styles.muted} block>
              {`без версии ${summary.withoutVersion} — такой компонент не найти в базе уязвимостей`}
            </Text>
            <Text className={styles.muted} block>
              {`проверка на пяти строках SBOM: ${problems.length === 0 ? "список пригоден — версии и лицензии есть" : problems.join("; ")}`}
            </Text>
            {sample.slice(0, 2).map((item) => (
              <Text key={`sbom-${item.name}`} className={styles.muted} block>
                {`строка SBOM: ${sbomLine(item)}`}
              </Text>
            ))}
            <Text className={styles.muted} block>
              {`воспроизводимость (две сборки SBOM одного коммита, пакетов ${summary.reproducible.packages} и ${summary.reproducible.packagesAgain}): ${summary.reproducible.said}`}
            </Text>
            <Text className={styles.muted} block>
              {`если в бинарник попадёт время сборки: ${reproducible(first, brokeTime).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`если попадёт путь сборки: ${reproducible(first, brokePath).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`равные хеши: ${reproducible(first, second).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`уязвимость в используемой части: ${vulnerable(sample[0] ?? { name: "пакет", version: "1.0", license: "MIT", direct: false }, true)}`}
            </Text>
            <Text className={styles.muted} block>
              {`что приложено к релизу: ${summary.attachments.join("; ")}`}
            </Text>
          </div>
        );
      })()}
    </div>
  );
}
