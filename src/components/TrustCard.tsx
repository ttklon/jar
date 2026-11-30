import { makeStyles, Text, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

/**
 * Журнал запусков не содержит подтверждений человеком, а правило earnedTrust
 * не подключено к исполнению расписаний. Не вычисляем разрешения из успехов и
 * не обещаем, что конкретное действие спросит или будет запущено автоматически.
 */
export function TrustCard() {
  const styles = useStyles();
  return (
    <div className={styles.card}>
      <Text weight="semibold" block>Что можно без вопроса</Text>
      <Text className={styles.muted} block>
        Журнал запусков не хранит подтверждения человеком: по успешным делам нельзя определить, что можно делать без вопроса.
      </Text>
      <Text className={styles.muted} block>
        Учёт доверия и автоматический запуск по расписанию пока не подключены. Требования к подтверждению зависят от действия и его риска.
      </Text>
    </div>
  );
}
