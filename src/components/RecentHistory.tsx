import { makeStyles, Text, tokens } from "@fluentui/react-components";
import type { RunRecord } from "../ipc";

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "8px 12px",
    marginBottom: "12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

/** Описывает записанный итог, а не доказывает факт выполнения действия. */
export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case "ok": return "записан итог «ok»";
    case "failed": return "записана ошибка";
    case "denied": return "записан отказ";
    case "cancelled": return "записана отмена";
    case "stopped": return "записана остановка; причина не указана в итоге";
    case "running": return "противоречие: статус running при отметке завершения";
    default: return "неизвестный итог";
  }
}

/** Из полученных записей, без понятия «непрочитано» и без вывода о присутствии. */
export function RecentHistory({ runs }: { runs: readonly RunRecord[] }) {
  const styles = useStyles();
  const finished = runs.filter((run) => run.finished_ms !== null);
  if (finished.length === 0) return null;

  return (
    <details className={styles.card}>
      <summary>Записи с отметкой завершения ({finished.length})</summary>
      <Text className={styles.muted} block>
        Показаны записи из 10 последних запусков на момент чтения; история может быть неполной.
        Список обновляется и может измениться, пока он открыт.
        Итог «ok» — запись программы, а не независимое подтверждение результата.
      </Text>
      <ul>
        {finished.map((run) => (
          <li key={run.id}>{`${run.subject} — ${outcomeLabel(run.outcome)}`}</li>
        ))}
      </ul>
    </details>
  );
}
