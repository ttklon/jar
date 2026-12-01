import { makeStyles, Text, tokens } from "@fluentui/react-components";

/** История не является источником живого состояния всех дел (D-077, шаг 177). */
const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

export function RightNowCard() {
  const styles = useStyles();
  return (
    <section className={styles.card} aria-label="Что сейчас">
      <Text weight="semibold" block>Что сейчас</Text>
      <Text className={styles.muted} block>
        Эта карточка не проверяет текущее состояние всех дел или ожидание ответа. Запись без завершения в истории может остаться после сбоя.
      </Text>
      <Text className={styles.muted} block>
        Посмотрите открытый план и историю перед повтором действия: часть изменений могла уже произойти.
      </Text>
    </section>
  );
}
