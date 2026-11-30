import { useMemo, useState } from "react";
import { Button, makeStyles, Text, tokens } from "@fluentui/react-components";
import { describe as economyDescribe, look, parse as parseMode, work } from "../lib/economy";
import { report as batteryReport, hours } from "../lib/battery";
import {
  PORTABLE_DIFF,
  SAME_ALWAYS,
  audit as portableAudit,
  before as portableBefore,
  dataPath as portableDataPath,
  tagline as portableTagline,
  update as portableUpdate,
  type Flavor,
} from "../lib/portableParity";
import { delay, payload, waiting } from "../lib/harshEnv";
import { checkMachines, whyThree, type Machine } from "../lib/threeMachines";
import { audit as auditHelp, diagnosis, firstAnswer, notAdvise, oneStep, STEPS } from "../lib/wontStart";
import { canWriteMyself, choose as chooseDisk, describe as describeDisk, type Place } from "../lib/diskChoice";
import { checks as adminChecks, explain as explainAdmin, needs as needsAdmin, withoutAdmin } from "../lib/noAdmin";

/**
 * «Требования и слабая машина» (шаги 232, 236, 253, 492).
 *
 * Четыре обещания, каждое из которых проверяемо только числом:
 *
 *  * **экономный режим** — реже замеры, короче анимации, и **та же работа**:
 *    режим не имеет права менять ни список дел, ни порог подтверждения;
 *  * **батарея** — «экономно» проверить нельзя, а «0,4 %/час» можно;
 *  * **медленная и пустая машина** — ожидание названо с числом секунд, а
 *    пустые данные это данные, а не ошибка;
 *  * **три машины** — набор из трёх средних слабую не заменяет.
 */

/**
 * Диски (шаг 121). Системный C: полон, D: с местом — тот самый случай, когда
 * тихий перенос был бы сюрпризом: человек не знает, где его файлы.
 */
const DISKS: readonly Place[] = [
  { drive: "C:", free: 1.5 * 1024 * 1024 * 1024, system: true },
  { drive: "D:", free: 240 * 1024 * 1024 * 1024, system: false },
];

/** Сколько нужно под модель: 4 ГБ — как у типичной модели на 7B. */
const NEEDED_BYTES = 4 * 1024 * 1024 * 1024;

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
  row: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" },
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

/**
 * Замеры батареи: десять минут простоя и десять — разговора.
 *
 * Покрытие больше минимума (5 минут) намеренно: замер на двух минутах правило
 * честно назвало бы «не измерено», и экран показывал бы причину вместо числа.
 */
const SAMPLES = [
  { at: 0, percent: 92.0, busy: false },
  { at: 5 * 60_000, percent: 91.96, busy: false },
  { at: 10 * 60_000, percent: 91.93, busy: false },
  { at: 0, percent: 92.0, busy: true },
  { at: 5 * 60_000, percent: 91.65, busy: true },
  { at: 10 * 60_000, percent: 91.3, busy: true },
];

/** Три машины приёмки: слабая — обязательна, не «если найдётся». */
const MACHINES: readonly Machine[] = [
  { name: "ноутбук 2015, 4 ГБ", class: "слабая", ram: 4, disk: 12 },
  { name: "рабочая, 8 ГБ", class: "средняя", ram: 8, disk: 60 },
  { name: "новая, 16 ГБ", class: "сильная", ram: 16, disk: 200 },
];

/** Та же работа в обоих режимах — то, что режим не имеет права изменить. */
const SAME_WORK = { actions: 835, confirmFrom: "опасное", refusal: "не выполняю без подтверждения" };

export function Requirements() {
  const styles = useStyles();
  const [mode, setMode] = useState(parseMode(null));
  const [slow, setSlow] = useState(false);
  const [empty, setEmpty] = useState(false);
  // Причина, которую человек прочитал в журнале. `null` — ещё не смотрел;
  // это честное «не знаю», а не «проблема не найдена».
  const [known, setKnown] = useState<string | null>(null);
  const [logMissing, setLogMissing] = useState(false);

  // Слабая машина: замеры раз в 10 секунд по железу. Режим её не подменяет.
  const hardware = { poll: 10_000, progress: 2_000, clock: 1_000 };
  const normal = look("auto", hardware);
  const economy = look("economy", hardware);
  const chosen = mode === "economy" ? economy : normal;

  const idleWork = work(SAME_WORK, "auto");
  const economyWork = work(SAME_WORK, "economy");
  const sameWork = idleWork.actions === economyWork.actions && idleWork.confirmFrom === economyWork.confirmFrom;

  const battery = useMemo(() => batteryReport(SAMPLES), []);

  // Пустая машина — отдельный случай, а не «медленная без данных»:
  // иначе проверяется одна крайность из двух.
  const env = empty ? "empty" : slow ? "slow" : "normal";
  const shown = payload(env, { facts: 3 }, { facts: 0 });

  const machineProblems = checkMachines(MACHINES);

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>
          Требования и слабая машина
        </Text>
        <Text className={styles.lead} block>
          Здесь всё проверяемое: числа, а не «экономно» и «быстро». Если что-то не измерено — так и
          сказано.
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {economyDescribe(mode)}
        </Text>
        <div className={styles.row}>
          <Button appearance={mode === "auto" ? "primary" : "secondary"} aria-pressed={mode === "auto"} onClick={() => setMode("auto")}>
            обычный
          </Button>
          <Button appearance={mode === "economy" ? "primary" : "secondary"} aria-pressed={mode === "economy"} onClick={() => setMode("economy")}>
            экономный
          </Button>
        </div>
        <Text className={styles.muted} block>
          {`замеры раз в ${chosen.cadence.poll} мс, анимации ${chosen.animationMs} мс`}
        </Text>
        <Text className={styles.muted} block>
          {sameWork
            ? `работа та же: ${economyWork.actions} дел, подтверждение от «${economyWork.confirmFrom}», отказ «${economyWork.refusal}»`
            : "работа изменилась — это дефект: режим не имеет права менять дела"}
        </Text>
        <Text className={styles.muted} block>
          слабая машина получает редкие замеры по железу, а не по режиму — иначе «экономно» значит «хуже»
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          Батарея: число, а не обещание
        </Text>
        <Text className={styles.muted} block>
          {battery.said}
        </Text>
        <Text className={styles.muted} block>
          {`от 50% заряда: ${hours(50, battery.busy.perHour) ?? "не измерено"} ч в разговоре`}
        </Text>
        <Text className={styles.muted} block>
          {battery.idle.perHour === null
            ? "простой не измерен — и это сказано, а не заменено оценкой"
            : "простой измерен: точки простоя в замерах есть"}
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          Медленная и пустая машина
        </Text>
        <div className={styles.row}>
          <Button appearance={slow ? "primary" : "secondary"} aria-pressed={slow} onClick={() => setSlow(!slow)}>
            {slow ? "медленная машина" : "обычная машина"}
          </Button>
          <Button appearance={empty ? "primary" : "secondary"} aria-pressed={empty} onClick={() => setEmpty(!empty)}>
            {empty ? "пустая машина" : "с данными"}
          </Button>
        </div>
        <Text className={styles.muted} block role="status" aria-live="polite">
          {waiting(env, slow ? delay(env) : 0) ?? "ожидание короткое: объяснять нечего"}
        </Text>
        <Text className={styles.muted} block>
          {`пустые данные — это данные: ${shown.facts} фактов, и это не ошибка`}
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {machineProblems.length === 0 ? `Приёмка на ${MACHINES.length} машинах разной силы` : `В наборе машин ${machineProblems.length} проблем`}
        </Text>
        <ul className={styles.list}>
          {MACHINES.map((machine) => (
            <li key={machine.name}>
              <Text className={styles.mono}>{`${machine.name} · ${machine.ram} ГБ · ${machine.disk} ГБ свободно`}</Text>
              <Text className={styles.muted} block>
                {`класс «${machine.class}»`}
              </Text>
            </li>
          ))}
        </ul>
        {machineProblems.map((problem) => (
          <Text key={problem} className={styles.muted} role="alert">
            {problem}
          </Text>
        ))}
        <details>
          <summary className={styles.muted}>почему три машины, а не одна</summary>
          <ul className={styles.list}>
            {whyThree().map((item) => (
              <li key={item.class}>
                <Text className={styles.muted}>{`«${item.class}» ловит: ${item.catches}`}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 108: «если не запускается». Худшая инструкция в этот момент —
        список из семи причин: человек с неработающей программой не знает,
        какая из них его, и закрывает страницу. Здесь три шага, у каждого —
        что должно быть видно, и ни одного совета «отключите антивирус».
        Отчёт диагностики собирается тем же `diagnosis`, что уходит в письмо.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Если не запускается: три шага
        </Text>
        <Text className={styles.muted} block>
          {firstAnswer(known)}
        </Text>
        <ul className={styles.list}>
          {STEPS.map((item) => (
            <li key={item.order}>
              <Text className={styles.muted} block>{`${item.order}. ${item.do}`}</Text>
              <Text className={styles.muted} block>{`видно: ${item.see}`}</Text>
            </li>
          ))}
        </ul>
        {/* Инструкция проверяется собой же: шаг без «что увидеть» — не шаг. */}
        {auditHelp().length > 0 ? (
          <Text className={styles.muted} role="alert">
            {`инструкция не проходит собственную проверку: ${auditHelp().join("; ")}`}
          </Text>
        ) : (
          <Text className={styles.muted} block>
            {`проверка инструкции: три шага, у каждого есть «что видно» (${STEPS.length})`}
          </Text>
        )}
        <div className={styles.row}>
          <Button
            appearance="secondary"
            onClick={() => {
              setLogMissing(true);
              setKnown("webview");
            }}
          >
            в журнале «нет WebView2»
          </Button>
          <Button appearance="secondary" onClick={() => setKnown(null)}>
            журнала нет
          </Button>
        </div>
        {known !== null ? (
          <Text className={styles.muted} block role="status" aria-live="polite">
            {`по этому случаю: ${oneStep(known)}`}
          </Text>
        ) : null}
        {logMissing ? (
          <Text className={styles.mono} block>
            {diagnosis(
              { windows: "Windows 10/11", webView2: false, user: "профиль" },
              null,
            )}
          </Text>
        ) : null}
        <details>
          <summary className={styles.muted}>чего мы не советуем и почему</summary>
          <ul className={styles.list}>
            {notAdvise().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {/*
        Шаг 121: где хранить и нужен ли администратор. Два вопроса, которые
        человек задаёт до установки, и оба решаются числами: «сколько места и
        на каком диске», «спросят ли пароль администратора».
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Место на диске
        </Text>
        {(() => {
          const choice = chooseDisk(DISKS, NEEDED_BYTES);
          return (
            <>
              <Text className={styles.muted} block>
                {describeDisk(choice)}
              </Text>
              <Text className={styles.muted} block>
                {canWriteMyself(choice)
                  ? "перенос не нужен: пишем туда, где уже лежит"
                  : "тихо переносить не будем: куда писать — решает человек, а не приложение"}
              </Text>
            </>
          );
        })()}
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          Администратор Windows
        </Text>
        <Text className={styles.muted} block>
          {`установка: ${explainAdmin("install")}`}
        </Text>
        <Text className={styles.muted} block>
          {`если откажете: ${explainAdmin("files")}`}
        </Text>
        <Text className={styles.muted} block>
          {`без администратора работает: ${withoutAdmin().join(", ")}`}
        </Text>
        <details>
          <summary className={styles.muted}>почему просим только там, где без этого нельзя</summary>
          <ul className={styles.list}>
            {adminChecks().map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
            <li>
              <Text className={styles.muted}>
                {`память просит администратора: ${needsAdmin("memory").needed ? "да — это дефект" : "нет"}`}
              </Text>
            </li>
          </ul>
        </details>
      </div>

      {/*
        Шаг 140: портативная сборка — те же проверки, а не «та же программа» на
        слово. Портативная выпадает из всех проверок, привязанных к установщику,
        и первым делом теряет подпись, обновления и журнал — а человеку это
        выглядит как обычная программа. Правило: портативность меняет **место**,
        а не поведение, и список изменённого назван.
      */}
      {(() => {
        const flavors: readonly Flavor[] = ["installer", "portable"];
        const full = [...SAME_ALWAYS];
        // Прогон, а не обещание: из портативной сборки убираем одну проверку и
        // смотрим, поймает ли правило.
        const broken = full.filter((check) => check !== "журнал первого запуска пишется");
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Установщик и портативная: одно поведение, два места
            </Text>
            {flavors.map((flavor) => (
              <Text key={`tag-${flavor}`} className={styles.muted} block>
                {`${portableTagline(flavor)} — ${portableBefore(flavor)}`}
              </Text>
            ))}
            <Text className={styles.muted} block>
              {`где данные: установщик — ${portableDataPath("installer", "C:\\Program Files\\ZShelper")}; портативная — ${portableDataPath("portable", "E:\\ZShelper")}`}
            </Text>
            <Text className={styles.muted} block>
              {`что меняет портативность: ${PORTABLE_DIFF.join("; ")}`}
            </Text>
            <Text className={styles.muted} block>
              {`чего не меняет никогда: ${SAME_ALWAYS.join("; ")}`}
            </Text>
            <Text className={styles.muted} block>
              {`обновление: установщик — ${portableUpdate("installer")}; портативная — ${portableUpdate("portable")}`}
            </Text>
            <Text className={styles.muted} block role="alert">
              {(() => {
                const found = portableAudit("portable", broken);
                return found.length === 0
                  ? "проверка портативной сборки промолчала о потерянной проверке — это дефект проверки"
                  : `если портативная потеряет журнал первого запуска: ${found.join("; ")}`;
              })()}
            </Text>
            <Text className={styles.muted} block>
              {`полный набор проверок: ${portableAudit("portable", full).length === 0 ? "нарушений нет — портативная не хитрит" : portableAudit("portable", full).join("; ")}`}
            </Text>
          </div>
        );
      })()}
    </div>
  );
}
