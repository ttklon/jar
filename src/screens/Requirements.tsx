import { makeStyles, Text, tokens } from "@fluentui/react-components";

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
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

/** Сведения и границы проверок, не измерение этой машины (шаг 173). */
export function Requirements() {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>Требования и слабая машина</Text>
        <Text className={styles.lead} block>
          Совместимость и скорость зависят от Windows, памяти, процессора, свободного места и выбранной модели.
          Работа на компьютере с 4 ГБ оперативной памяти пока не подтверждена ручной проверкой.
        </Text>
      </div>

      <section className={styles.card} aria-label="Замеры и производительность">
        <Text weight="semibold" block>Замеры и производительность</Text>
        <Text className={styles.muted} block>
          Этот экран не измеряет скорость, расход батареи или свободное место на дисках и не проверяет работу на трёх машинах.
          Время запуска, устойчивость и расход батареи на вашем устройстве неизвестны.
        </Text>
        <Text className={styles.muted} block>
          Отдельного экономного режима здесь нет: переключение примера не меняло работу приложения.
        </Text>
      </section>

      <section className={styles.card} aria-label="Установка и данные">
        <Text weight="semibold" block>Установка и данные</Text>
        <Text className={styles.muted} block>
          Текущий установщик NSIS настроен для текущего пользователя. Portable запускается из распакованной папки,
          но данные и логи могут сохраняться вне неё, в том числе в %LOCALAPPDATA%\ZShelper.
        </Text>
        <Text className={styles.muted} block>
          Автоматического обновления внутри приложения пока нет. Сборка не имеет подтверждённой Authenticode-подписи;
          сверка хеша проверяет совпадение файлов, но не подтверждает издателя.
        </Text>
      </section>

      <section className={styles.card} aria-label="Если приложение не запускается">
        <Text weight="semibold" block>Если приложение не запускается</Text>
        <Text className={styles.muted} block>
          Для окна нужен WebView2. Этот экран не проверяет его наличие и не читает журнал запуска.
          Не отключайте защиту Windows ради запуска; при ошибке сохраните её описание без личных данных и секретов.
        </Text>
      </section>
    </div>
  );
}
