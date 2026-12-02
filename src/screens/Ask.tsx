import { screen as emptyScreen, usable as emptyUsable, again as emptyAgain } from "../lib/emptyWay";
import { warning as routeWarning } from "../lib/remoteRoute";
import { fill } from "../lib/freshWins";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Input,
  makeStyles,
  Spinner,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import { MicRegular, SearchRegular } from "@fluentui/react-icons";
import { cancelTool, checkPlan, isTauri, planFor, runPlan, savePlan } from "../ipc";
import type { PlanCheck, PlanItem, PlanReport } from "../ipc";
import { ask } from "../i18n/ru";
import { speak } from "../lib/voice";
import { useVoice } from "../lib/useVoice";
import { describePlanParams } from "../lib/planPreview";
import { ActionList } from "../components/ActionList";
import { ErrorLine } from "../components/ErrorLine";

const LIMIT = 8;

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "16px" },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
  note: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    maxWidth: "78ch",
  },
  bar: { display: "flex", gap: "10px", alignItems: "center", maxWidth: "70ch" },
  input: { flex: 1 },
  center: {
    display: "flex",
    gap: "10px",
    alignItems: "center",
    color: tokens.colorNeutralForeground2,
  },
  error: { color: tokens.colorPaletteRedForeground2 },
  list: { display: "flex", flexDirection: "column", gap: "8px", maxWidth: "96ch" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "12px 14px",
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  head: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" },
  example: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  key: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase100,
    color: tokens.colorNeutralForeground3,
  },
  meta: {
    display: "flex",
    gap: "10px",
    alignItems: "center",
    flexWrap: "wrap",
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  hand: { color: tokens.colorPaletteGreenForeground2, fontWeight: tokens.fontWeightSemibold },
  noHand: { color: tokens.colorNeutralForeground3, fontStyle: "italic" },
  count: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  plan: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    maxWidth: "96ch",
  },
  problems: { margin: 0, paddingLeft: "18px", fontSize: tokens.fontSizeBase200 },
  problem: { color: tokens.colorPaletteRedForeground2 },
  okPlan: { color: tokens.colorPaletteGreenForeground2, fontSize: tokens.fontSizeBase200 },
});

export function Ask() {
  const styles = useStyles();
  const [query, setQuery] = useState("");
  /**
   * Шаг 188: что уже искали. Второй раз тот же запрос и тот же ответ — это уже не
   * «не нашлось», а «не меняется», и об этом надо сказать, иначе человек решит,
   * что кнопка не сработала.
   */
  const [searched, setSearched] = useState<string[]>([]);
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planJson, setPlanJson] = useState("");
  const [check, setCheck] = useState<PlanCheck | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [approved, setApproved] = useState<number[]>([]);
  const [report, setReport] = useState<PlanReport | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [systemSpeechConsent, setSystemSpeechConsent] = useState(false);
  const [spokenNote, setSpokenNote] = useState<string | null>(null);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  // Шаг 110: память и свежая фраза. Память здесь — последняя просьба, которую
  // человек уже говорил: своё же слово, а не догадка модели. Поле **не
  // заполняется** ею: заполненное поле неотличимо от сказанного, и подсказка
  // побеждает по умолчанию. Правило применяется на настоящих значениях: что
  // сказано сейчас и что помнится — `fill` решает, что взять, и что сказать.
  const [memory, setMemory] = useState("");
  const hint = fill({ said: query, remembered: memory });

  const searchRequest = useRef(0);
  const planRequest = useRef(0);
  /** Номер запуска плана: «стоп» и поздний успех не должны спорить, кто прав. */
  const planRunRequest = useRef(0);

  const search = useCallback((text: string) => {
    const trimmed = text.trim();
    const request = ++searchRequest.current;
    if (trimmed.length === 0) {
      // Пустой запрос — не ошибка: возвращаем экран в исходное состояние.
      setItems(null);
      setBusy(false);
      setError(null);
      return;
    }

    setBusy(true);
    setError(null);
    planFor(trimmed, LIMIT)
      .then((result) => {
        if (request !== searchRequest.current) return;
        setItems(result);
        // Помним, что уже спрашивали: повтор того же запроса должен быть назван,
        // а не выглядеть как «кнопка не сработала».
        if (result.length === 0) setSearched((was) => (was.includes(trimmed) ? was : [...was, trimmed]));
      })
      .catch((reason: unknown) => {
        if (request === searchRequest.current) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      })
      .finally(() => {
        if (request === searchRequest.current) setBusy(false);
      });
  }, []);

  // Сказать задачу: услышанное идёт в тот же поиск, что и напечатанное. Голос — это
  // только вход, дальше обычный путь: реестр, руки, политика.
  const voice = useVoice({
    enabled: systemSpeechConsent,
    disabledReason: ask.voiceConsentRequired,
    onText: (text) => {
      setVoiceError(null);
      setQuery(text);
      search(text);
    },
    onError: (message) => setVoiceError(message),
    nothingHeard: ask.voiceNothing,
  });

  // Счётчик секунд: человек должен видеть, что его слушают прямо сейчас.
  useEffect(() => {
    if (!voice.listening) {
      setVoiceSeconds(0);
      return;
    }
    const timer = setInterval(() => setVoiceSeconds((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [voice.listening]);

  const verifyPlan = useCallback(() => {
    const request = ++planRequest.current;
    const source = planJson;
    setPlanBusy(true);
    setPlanError(null);
    setSaved(false);
    setReport(null);
    setCheck(null);
    setApproved([]);
    checkPlan(source)
      .then((result) => {
        if (request === planRequest.current) setCheck(result);
      })
      .catch((reason: unknown) => {
        if (request === planRequest.current) {
          setPlanError(reason instanceof Error ? reason.message : String(reason));
        }
      })
      .finally(() => {
        if (request === planRequest.current) setPlanBusy(false);
      });
  }, [planJson]);

  const storePlan = useCallback(() => {
    const request = ++planRequest.current;
    const source = planJson;
    setPlanBusy(true);
    setPlanError(null);
    savePlan(source)
      .then((result) => {
        if (request !== planRequest.current) return;
        setCheck(result);
        setSaved(result.problems.length === 0);
      })
      .catch((reason: unknown) => {
        if (request === planRequest.current) {
          setPlanError(reason instanceof Error ? reason.message : String(reason));
        }
      })
      .finally(() => {
        if (request === planRequest.current) setPlanBusy(false);
      });
  }, [planJson]);

  const executePlan = useCallback(() => {
    // Запускаем ровно то, что проверили: правка текста после проверки не должна
    // просачиваться в исполнение в обход проверки.
    const validated = check?.plan;
    if (!validated) return;

    // Номер запуска: нажатый «стоп» или правка плана не должны получить поздний
    // успех вместо остановки — так же, как на экране «Голос».
    const request = ++planRunRequest.current;
    setPlanBusy(true);
    setPlanError(null);
    setReport(null);
    runPlan(JSON.stringify(validated), approved)
      .then((result) => {
        if (request !== planRunRequest.current) return;
        setReport(result);
        // Проговариваем итог: человек не смотрит в экран, он говорит.
        const phrase = result.stopped
          ? ask.planSpeechStopped(result.stopped)
          : ask.planSpeech(result.steps.length);
        setSpokenNote(speak(phrase) ? null : ask.voiceSilent);
      })
      .catch((reason: unknown) => {
        if (request !== planRunRequest.current) return;
        setPlanError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (request === planRunRequest.current) setPlanBusy(false);
      });
  }, [check, approved]);

  /**
   * Остановить план, который уже идёт.
   *
   * До этого остановить план на этом экране было нечем: человек нажимал «Выполнить
   * план» и мог только ждать. Начатый шаг просим бросить, сделанное не откатываем.
   */
  const stopPlan = useCallback(() => {
    planRunRequest.current += 1;
    void cancelTool().catch(() => undefined);
    setPlanBusy(false);
    setPlanError(null);
    setReport(null);
    setSpokenNote(ask.planStoppedByMe);
    speak(ask.planStoppedByMe);
  }, []);

  return (
    <div className={styles.root}>
      <Text as="h1" size={700}>
        {ask.title}
      </Text>
      <Text className={styles.lead}>{ask.lead}</Text>

      <section className={styles.plan}>
        <Text as="h2" size={500}>
          {ask.planTitle}
        </Text>
        <Text className={styles.note}>{ask.planLead}</Text>
        {!isTauri() ? (
          <Text className={styles.note}>{ask.planNoPlan}</Text>
        ) : (
          <>
            <Textarea
              value={planJson}
              placeholder={ask.planPlaceholder}
              aria-label={ask.planTitle}
              resize="vertical"
              disabled={planBusy}
              textarea={{ spellCheck: false }}
              onChange={(_, data) => {
                planRequest.current += 1;
                setPlanBusy(false);
                setPlanJson(data.value);
                setCheck(null);
                setApproved([]);
                setReport(null);
                setSaved(false);
                setPlanError(null);
              }}
            />
            <div className={styles.bar}>
              <Button disabled={planBusy} onClick={verifyPlan}>
                {ask.planCheck}
              </Button>
              <Button
                appearance="primary"
                disabled={planBusy || check === null || check.problems.length > 0}
                onClick={storePlan}
              >
                {ask.planSaving}
              </Button>
              {saved ? <Text className={styles.okPlan}>{ask.planSaved}</Text> : null}
            </div>
          </>
        )}

        {planError ? (
          <Text className={styles.error} role="alert" aria-live="polite">
            {ask.planError}: {planError}
          </Text>
        ) : null}

        {check !== null && check.problems.length === 0 ? (
          <>
            <Text className={styles.okPlan}>{ask.planOk(check.plan?.steps.length ?? 0)}</Text>
            {check.plan ? (
              <Text className={styles.note}>{`${ask.planGoal}: ${check.plan.goal}`}</Text>
            ) : null}
            <Text className={styles.note}>{ask.planStepsTitle}</Text>
            {check.plan ? (
              <ol className={styles.problems}>
                {check.plan.steps.map((step, index) => (
                  <li key={`${step.registry}-${index}`}>
                    {`${index + 1}. ${step.registry} · ${describePlanParams(step.params)}${step.why ? ` · ${step.why}` : ""}`}
                  </li>
                ))}
              </ol>
            ) : null}
            <ul className={styles.problems}>
              {check.gates.map((gate) => {
                const risky = gate.decision === "confirm";
                return (
                  <li key={gate.position}>
                    <label>
                      {risky ? (
                        <input
                          type="checkbox"
                          aria-label={ask.planApprove(gate.position)}
                          checked={approved.includes(gate.position)}
                          onChange={(event) =>
                            setApproved((current) =>
                              event.target.checked
                                ? [...current, gate.position]
                                : current.filter((position) => position !== gate.position),
                            )
                          }
                        />
                      ) : null}
                      {" "}
                      {ask.planStep(
                        gate.position,
                        gate.registry,
                        ask.planRisk[gate.risk] ?? gate.risk,
                      )}
                      {risky ? ` · ${ask.planNeedsApproval}` : ""}
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className={styles.bar}>
              <Button
                appearance="primary"
                disabled={
                  planBusy ||
                  check.gates.some(
                    (gate) =>
                      gate.decision === "confirm" && !approved.includes(gate.position),
                  )
                }
                onClick={executePlan}
              >
                {ask.planRun}
              </Button>
              <Button appearance="subtle" disabled={!planBusy} onClick={stopPlan}>
                {ask.planStop}
              </Button>
            </div>
          </>
        ) : null}

        {report !== null ? (
          <>
            <Text weight="semibold">{ask.planReportTitle}</Text>
            {/* Итог плана объявляется целиком — и провалы, и успехи: это
                ответ на «что получилось», и человек ждёт его после запуска. */}
            <ul className={styles.problems} role="status" aria-live="polite">
              {report.steps.map((step) => (
                <li
                  key={step.position}
                  className={step.status === "ok" ? styles.okPlan : styles.problem}
                >
                  {`шаг ${step.position}: ${step.registry}`}:{" "}
                  {step.status === "ok"
                    ? ask.planStepOk
                    : step.status === "cancelled"
                      ? ask.planStepCancelled
                      : ask.planStepFailed}
                  {step.evidence ? ` · ${step.evidence}` : ""}
                  {step.reason ? ` · ${step.reason}` : ""}
                </li>
              ))}
            </ul>
            {report.stopped ? (
              <>
                <ErrorLine className={styles.problem} text={ask.planStopped(report.stopped)} />
                <Text className={styles.note}>{ask.planReviewWarning}</Text>
              </>
            ) : null}
          </>
        ) : null}

        {check !== null && check.problems.length > 0 ? (
          <>
            <ErrorLine className={styles.problem} text={ask.planProblems(check.problems.length)} />
            {/* Один `alert` на список, а не на каждую строку: пять проблем —
                пять перебиваний подряд, и человек не слышит ни одной. Число
                проблем уже сказано в `ErrorLine` выше. */}
            <ul className={styles.problems} role="alert">
              {check.problems.map((problem, index) => (
                <li key={`${problem.position}-${index}`} className={styles.problem}>
                  {problem.position > 0 ? `шаг ${problem.position}: ` : ""}
                  {problem.registry ? `${problem.registry} — ` : ""}
                  {problem.problem}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <label>
        <input
          type="checkbox"
          aria-label={ask.voiceConsent}
          checked={systemSpeechConsent}
          onChange={(event) => setSystemSpeechConsent(event.target.checked)}
        />{" "}
        {ask.voiceConsent}
      </label>
      <Text className={styles.note}>{ask.voiceConsentHint}</Text>
      {/* Шаг 216: согласие на микрофон не разрешает удалённую модель — но и
          «разрешает» здесь нечего: маршрута нет. Сказать это прямо дешевле, чем
          оставить человека гадать, куда уходит его фраза. */}
      <Text className={styles.note}>{routeWarning({ url: "" }, []).said}</Text>

      <form
        className={styles.bar}
        onSubmit={(event) => {
          event.preventDefault();
          // Сказанное запоминается **после** поиска, и только как подсказка на
          // следующий раз: сказанному сейчас память не мешает (шаг 110).
          search(query);
          if (query.trim() !== "") setMemory(query.trim());
        }}
      >
        <Input
          className={styles.input}
          value={query}
          placeholder={ask.placeholder}
          aria-label={ask.placeholder}
          onChange={(_, data) => setQuery(data.value)}
        />
        <Button
          icon={<MicRegular />}
          aria-label={ask.voiceSay}
          title={ask.voiceHold}
          onPointerDown={(event) => {
            event.preventDefault();
            voice.start();
          }}
          onPointerUp={() => voice.stop()}
          onPointerLeave={() => voice.stop()}
          onPointerCancel={() => voice.stop()}
          onKeyDown={(event) => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            if (!event.repeat) voice.start();
          }}
          onKeyUp={(event) => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            voice.stop();
          }}
        >
          {voice.listening ? ask.voiceListening(voiceSeconds) : ask.voiceSay}
        </Button>
        <Button appearance="primary" icon={<SearchRegular />} type="submit" disabled={busy}>
          {busy ? ask.searching : ask.find}
        </Button>
      </form>

      {/*
        Подсказка отличима от сказанного словами, а не цветом: `fill` помечает
        подстановку и называет противоречие. Пока человек что-то набрал, в
        поле его слово — поэтому подсказка показывается отдельной строкой и
        поле не трогает. Разошлось с памятью — это сказано, а не исправлено
        молча.
      */}
      {hint.hint !== "" ? (
        <Text className={styles.note}>{`в памяти: «${memory}» — это подсказка, а не ваши слова`}</Text>
      ) : null}
      {hint.note !== "" ? (
        <Text className={styles.note} role="status" aria-live="polite">
          {hint.note}
        </Text>
      ) : null}

      <Text className={styles.note}>{ask.voiceHold}</Text>
      <Text className={styles.note}>{ask.voiceNote}</Text>

      {voiceError ? <Text className={styles.error} role="alert" aria-live="polite">{voiceError}</Text> : null}
      {spokenNote ? <Text className={styles.note}>{spokenNote}</Text> : null}

      {error ? (
        <Text className={styles.error} role="alert" aria-live="polite">
          {ask.loadError}: {error}
        </Text>
      ) : busy ? (
        <div className={styles.center} role="status" aria-live="polite">
          <Spinner size="tiny" />
          <Text>{ask.searching}</Text>
        </div>
      ) : items === null ? (
        <Text className={styles.note}>{ask.hint}</Text>
      ) : items.length === 0 ? (
        /*
          Шаг 188: пустота с выходом, а не тупик. «Ничего не нашлось» отвечает на
          «есть ли это здесь» и молчит на «что теперь делать»; три шага — ответ
          на второй вопрос, и у каждого есть действие, а не совет.
        */
        (() => {
          const got = emptyScreen("unknown", query);
          if (!emptyUsable(got).ok) {
            return <Text className={styles.note}>{ask.empty}</Text>;
          }
          const repeat = emptyAgain("unknown", query, searched);
          return (
            <div role="status" aria-live="polite">
              {repeat.length > 0 ? <Text className={styles.note}>{repeat}</Text> : null}
              <Text weight="semibold">{got.title}</Text>
              <Text className={styles.note} block>
                {got.why}
              </Text>
              {got.steps.map((step) => (
                <Text key={step.said} className={styles.note} block>
                  {`· ${step.said} — ${step.act}`}
                </Text>
              ))}
            </div>
          );
        })()
      ) : (
        <>
          <Text className={styles.count}>{ask.found(items.length)}</Text>
          <ActionList items={items} />
        </>
      )}
    </div>
  );
}
