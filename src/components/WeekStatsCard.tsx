import { useEffect, useState } from "react";
import { Button, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { isTauri, memoryRuns } from "../ipc";
import { between, compare, week, type Deed, type Stats } from "../lib/myStats";

/**
 * «Как у меня дела» — одна сводка за неделю на экране «Голос» (шаг 44).
 *
 * Два модуля говорили об одном: `myStats` (сводка с сэкономленным временем) и
 * `weekCounters` (неделя к неделе). Сведены к одному: счёт и сравнение берутся
 * из `myStats.week/between/compare`: два непересекающихся окна по времени начала
 * и ограниченная выборка сохранённых запусков, а не полный список действий.
 *
 * Правила, которые тут видны человеку:
 *
 *  * отмены считаются **отдельно** от отказов: «я передумал» и «не получилось» —
 *    разные вещи, и смешивать их значит делать отчёту упрёк;
 *  * пустая выборка — не доказательство того, что дел не было;
 *  * сэкономленное время показывается только если его правда можно посчитать.
 */

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

/** Не угадываем успех по префиксу или по отсутствию записи о завершении. */
export function toDeeds(runs: readonly { started_ms: number; outcome: string; finished_ms: number | null }[]): Deed[] {
  return runs.map((run) => {
    let outcome: Deed["outcome"] = "unknown";
    if (run.finished_ms === null) outcome = "unfinished";
    else if (run.outcome === "ok") outcome = "done";
    else if (run.outcome === "cancelled") outcome = "cancelled";
    else if (run.outcome === "failed" || run.outcome === "denied") outcome = "failed";
    // План может остановиться по разным причинам, не только из-за отмены человеком.
    else if (run.outcome === "stopped") outcome = "stopped";
    return { at: run.started_ms, outcome, savedMs: null };
  });
}

const RUN_LIMIT = 100;
const WEEK_MS = 7 * 86_400_000;

type WeekSummary = { now: Stats; said: string; limited: boolean };

/** Сводка по запрошенным записям, а не по всем фактическим действиям. */
export function summaryOf(runs: Parameters<typeof toDeeds>[0], now: number): WeekSummary {
  const deeds = toDeeds(runs);
  const current = week(deeds, now);
  // Точка ровно на границе принадлежит только текущей неделе.
  const previous = between(deeds, now - 2 * WEEK_MS, now - WEEK_MS);
  const limited = runs.length >= RUN_LIMIT;
  return {
    now: current,
    limited,
    said: limited
      ? "Сравнение недель недоступно: история могла не поместиться в выборку."
      : compare(current, previous),
  };
}

export function WeekStatsCard() {
  const styles = useStyles();
  const [got, setGot] = useState<WeekSummary | null>(null);
  const browser = !isTauri();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (browser) return;
    let alive = true;
    setError(false);
    setGot(null);
    memoryRuns(RUN_LIMIT)
      .then((runs) => {
        if (!alive) return;
        setGot(summaryOf(runs, Date.now()));
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [retry, browser]);

  if (browser) {
    return (
      <div className={styles.card}>
        <Text weight="semibold">Как у меня дела</Text>
        <Text>В браузере история запусков приложения недоступна; недельную сводку здесь не посчитать.</Text>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.card} role="alert">
        <Text weight="semibold">Как у меня дела</Text>
        <Text>Не удалось прочитать историю запусков и посчитать неделю.</Text>
        <Button onClick={() => setRetry((n) => n + 1)}>Попробовать снова</Button>
      </div>
    );
  }

  if (got === null) {
    return (
      <div className={styles.card} role="status" aria-live="polite">
        <Text weight="semibold">Как у меня дела</Text>
        <Text className={styles.muted}>считаю за неделю…</Text>
        <Spinner size="tiny" />
      </div>
    );
  }

  return (
    <div className={styles.card}>
      <Text weight="semibold" block>
        Как у меня дела
      </Text>
      <Text className={styles.muted}>
        На момент чтения: по сохранённым записям запусков за семь суток от времени начала; история может быть неполной.
        Итог «ok» — запись программы, не независимая проверка результата.
      </Text>
      {got.limited ? <Text className={styles.muted}>Показаны только последние 100 записей; более старые могли не попасть в выборку.</Text> : null}
      <Text>{got.now.said}</Text>
      <Text className={styles.muted}>{got.said}</Text>
      <Button onClick={() => setRetry((n) => n + 1)}>Обновить сводку</Button>
      {got.now.failed > 0 ? (
        <Text className={styles.muted}>причины неудач или отказов можно посмотреть в журнале</Text>
      ) : null}
    </div>
  );
}
