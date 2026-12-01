import { makeStyles, Text, tokens } from "@fluentui/react-components";

/** Информация об удалении, не управление деинсталлятором (D-063, D-064, шаг 172). */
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
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

export function UninstallCard() {
  const styles = useStyles();
  return (
    <section className={styles.card} aria-label="Удаление программы">
      <Text weight="semibold" block>Удаление программы</Text>
      <Text className={styles.muted} block>
        Эта карточка ничего не удаляет и не передаёт выбор в деинсталлятор. Перед удалением сохраните важные данные.
      </Text>
      <Text className={styles.muted} block>
        Закройте приложение через меню трея «Выход». Установленную версию удаляют через настройки Windows; portable-версию — удалением распакованных файлов программы.
      </Text>
      <Text className={styles.muted} block>
        Данные и логи могут оставаться вне папки программы, в том числе в %LOCALAPPDATA%\ZShelper. Эта карточка не проверяет их состав, размер или сохранность и не удаляет их.
      </Text>
      <Text className={styles.muted} block>
        Автоматическое удаление записи автозапуска не подтверждено. Если вы её включали, отключите в настройках до удаления и проверьте состояние отдельно.
      </Text>
      <Text className={styles.muted} block>
        Наличие WebView2, свободное место и совместимость этой машины здесь не проверяются. Результат установки и удаления на вашей машине нужно проверить отдельно.
      </Text>
    </section>
  );
}
