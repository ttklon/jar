import { useEffect, useRef, useState } from "react";
import { Button, Spinner, makeStyles, Text, tokens } from "@fluentui/react-components";
import { isTauri, memoryRuns, scheduleAdd, schedules } from "../ipc";
import type { RunRecord, ScheduleRow } from "../ipc";
import { fromDeed, preview, whereButton, type Done } from "../lib/fromOneDeed";
import { duringFirstMonth, grewUp, SHOWS_NEEDED, type Rule } from "../lib/firstMonth";

/** Карточка сохраняет описание из журнала, но ещё не запускает дела автоматически. */

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  row: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" },
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
});

/** Дело из записи журнала — так, как его видит человек. */
export function doneOf(run: RunRecord): Done {
  return {
    what: run.subject,
    at: run.started_ms,
    steps: run.steps.map((step) => ({ kind: step.tool, target: step.evidence })),
    // Запись об успехе не доказывает, что человек подтверждал каждый шаг.
    completed: run.outcome === "ok" && run.finished_ms !== null && run.steps.every((step) => step.ok),
  };
}

export function EveryDayCard({ canEdit = true, onSchedulesChanged, onScheduleError }: {
  canEdit?: boolean;
  onSchedulesChanged?: (rows: ScheduleRow[]) => void;
  onScheduleError?: (message: string) => void;
} = {}) {
  const styles = useStyles();
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [runsError, setRunsError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [made, setMade] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  // Родитель перечитал список после неопределённого исхода.
  const wasEditable = useRef(canEdit);
  useEffect(() => {
    if (canEdit && !wasEditable.current && onScheduleError) setUncertain(false);
    wasEditable.current = canEdit;
  }, [canEdit, onScheduleError]);

  useEffect(() => {
    if (!isTauri()) {
      setRuns([]);
      return;
    }
    let alive = true;
    setRuns(null);
    setRunsError(false);
    memoryRuns(20)
      .then((got) => { if (alive) setRuns(got); })
      .catch(() => { if (alive) setRunsError(true); });
    return () => { alive = false; };
  }, [retry]);

  const last = runs?.find((run) => run.steps.length > 0 && doneOf(run).completed) ?? null;
  const plan = last === null ? null : fromDeed(doneOf(last));

  // Молодое правило: месяц и пять показов. Оба условия, а не одно.
  const young: Rule = { createdAt: Date.now() - 10 * 86_400_000, ranQuietly: 3, acknowledged: 2 };
  const grown: Rule = { createdAt: Date.now() - 40 * 86_400_000, ranQuietly: 5, acknowledged: 5 };
  const monthOnly: Rule = { createdAt: Date.now() - 40 * 86_400_000, ranQuietly: 1, acknowledged: 1 };

  return (
    <div className={styles.card}>
      <div>
        <Text weight="semibold" block>
          Каждый день в это время
        </Text>
        <Text className={styles.muted} block>
          {whereButton()}
        </Text>
      </div>

      {runsError ? (
        <div role="alert">
          <Text>Не удалось прочитать историю запусков; выбрать дело для расписания пока нельзя.</Text>
          <Button onClick={() => setRetry((n) => n + 1)}>Попробовать снова</Button>
        </div>
      ) : runs === null ? (
        <div role="status" aria-live="polite">
          <Spinner size="tiny" />
          <Text className={styles.muted}> смотрю последние дела…</Text>
        </div>
      ) : plan === null ? (
        <Text className={styles.muted}>
          среди полученных записей нет успешно завершённого дела с шагами; состояние журнала этим экраном не подтверждено
        </Text>
      ) : (
        <>
          <ul className={styles.list}>
            {preview(plan)
              .split("\n")
              .map((line) => (
                <li key={line}>
                  <Text className={styles.muted}>{line}</Text>
                </li>
              ))}
          </ul>
          {plan.ok ? (
            <div className={styles.row}>
            <Button
              disabled={!plan.ok || busy || uncertain || !canEdit}
              onClick={() => {
                if (!plan.ok) return;
                setBusy(true);
                setMade(null);
                setSaid(null);
                scheduleAdd(plan.what, "daily", plan.minute)
                  .then((rows) => {
                    setBusy(false);
                    setMade(plan.label);
                    setSaid(`описание расписания сохранено: ${plan.said}. Всего расписаний: ${rows.length}. Автоматический запуск пока не подключён.`);
                    onSchedulesChanged?.(rows);
                  })
                  .catch((reason: unknown) => {
                    setBusy(false);
                    const message = reason instanceof Error ? reason.message : String(reason);
                    if (message.startsWith("не удалось проверить файл после замены:") ||
                        message.startsWith("не удалось подтвердить замену файла:")) {
                      setUncertain(true);
                      setMade(null);
                    }
                    setSaid(message);
                    onScheduleError?.(message);
                  });
              }}
            >
              {plan.label}
            </Button>
            </div>
          ) : null}
        </>
      )}

      {uncertain && !onScheduleError ? (
        <Button disabled={busy} onClick={() => {
          setBusy(true);
          schedules()
            .then((rows) => {
              setUncertain(false);
              setSaid("Список расписаний перечитан; проверьте его перед повтором.");
              onSchedulesChanged?.(rows);
            })
            .catch((reason: unknown) => setSaid(reason instanceof Error ? reason.message : String(reason)))
            .finally(() => setBusy(false));
        }}>
          Прочитать список расписаний
        </Button>
      ) : null}

      {made !== null ? (
        <Text className={styles.mono} role="status" aria-live="polite">
          {made}
        </Text>
      ) : null}

      <details>
        <summary className={styles.muted}>Пример правил доверия — не сведения об этом расписании</summary>
        <Text className={styles.muted} block>
          {`пример первого месяца: ${duringFirstMonth(young, Date.now()).said}`}
        </Text>
        <Text className={styles.muted} block>{`пример: ${grewUp(grown, Date.now()).said}`}</Text>
        <Text className={styles.muted} block>{`пример: ${grewUp(monthOnly, Date.now()).said}`}</Text>
        <Text className={styles.muted} block>{`в примере нужно показов: ${SHOWS_NEEDED}`}</Text>
      </details>

      {said !== null ? (
        <Text className={styles.muted} role="status" aria-live="polite">
          {said}
        </Text>
      ) : null}
    </div>
  );
}
