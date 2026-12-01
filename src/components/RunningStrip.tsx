import { makeStyles, Text, tokens } from "@fluentui/react-components";
import type { RunRecord } from "../ipc";

/** Только записи истории: по ним нельзя узнать живое выполнение или запрос ответа. */
const useStyles = makeStyles({
  strip: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "8px 12px",
    marginBottom: "12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  text: { fontSize: tokens.fontSizeBase300 },
  more: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

type HistoryEntry = Pick<RunRecord, "id" | "subject">;

export function RunningStrip({ unfinished = [], inconsistent = [], atLimit = false }: {
  unfinished?: readonly HistoryEntry[];
  inconsistent?: readonly HistoryEntry[];
  atLimit?: boolean;
}) {
  const styles = useStyles();
  if (unfinished.length === 0 && inconsistent.length === 0 && !atLimit) return null;

  return (
    <section className={styles.strip} aria-label="Записи истории" role="status" aria-live="polite">
      {unfinished.length > 0 ? (
        <>
          <Text className={styles.text}>Записи без отметки завершения:</Text>
          <ul>{unfinished.map((entry) => <li key={entry.id}>{entry.subject}</li>)}</ul>
        </>
      ) : null}
      {inconsistent.length > 0 ? (
        <>
          <Text className={styles.text}>Записи с противоречивым состоянием:</Text>
          <ul>{inconsistent.map((entry) => <li key={entry.id}>{entry.subject}</li>)}</ul>
        </>
      ) : null}
      <Text className={styles.more}>
        Это записи на момент последнего чтения истории, а не подтверждение, что дело сейчас выполняется или ждёт ответа. После сбоя запись может остаться незавершённой.
      </Text>
      <Text className={styles.more}>
        Читаются только 10 последних записей; более старые могут отсутствовать в этом списке.
      </Text>
      {atLimit ? <Text className={styles.more}>Достигнут предел выборки: список может быть неполным.</Text> : null}
    </section>
  );
}
