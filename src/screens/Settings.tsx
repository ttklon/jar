import { useEffect, useState } from "react";
import { Button, makeStyles, Spinner, Switch, Text, tokens } from "@fluentui/react-components";
import { autostartDisable, autostartEnable, autostartStatus, isTauri } from "../ipc";
import { HINT_MS, cases as trayCases, hintText, notDo as trayNotDo, start as trayStart, type How } from "../lib/trayStart";
import type { Autostart } from "../ipc";
import { t } from "../i18n/ru";
import type { ThemeChoice } from "../lib/theme";
import { ask as askSystem, note as systemNote } from "../lib/contrast";
import { UndoCard } from "./Undo";
import { ResourceReportCard } from "../components/ResourceReport";
import { DataPlaces } from "./DataPlaces";
import { SelfCheckCard } from "./SelfCheck";
import { RecentFailures } from "../components/RecentFailures";
import { MemoryNote } from "../components/MemoryNote";
import { MemoryBackups } from "../components/MemoryBackups";
import { MemoryFacts } from "../components/MemoryFacts";
import { TextSizeCard } from "../components/TextSizeCard";
import { HotkeyCard } from "../components/HotkeyCard";
import { StartupCard } from "../components/StartupCard";
import { UpdateCard } from "../components/UpdateCard";
import { UninstallCard } from "../components/UninstallCard";
import { SleepCard } from "../components/SleepCard";
import { MonitorCard } from "../components/MonitorCard";
import { Diagnostics } from "../components/Diagnostics";
import { SupportCard } from "../components/SupportCard";
import { cannotDisable, levels, show as noticeShow, type SuccessLevel } from "../lib/noticePolicy";

/** Ключ настройки уведомлений. Один, чтобы не разъехаться с чтением. */
const NOTICE_KEY = "zshelper.noticeSuccess";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "760px" },
  // Отступ сверху больше, чем между карточками: раздел начинается заметно, а не
  // продолжается. Без этого три заголовка читаются как ещё три карточки.
  sectionTitle: { display: "block", marginTop: "10px" },
  // Список причин — с отступом и без «точек во весь экран»: это объяснение, а
  // не перечень опций.
  mutedList: { margin: "0", paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "4px" },
  lead: { color: tokens.colorNeutralForeground2 },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  row: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "16px" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
});

export function Settings({
  theme,
  dark,
  onThemeChange,
  onShowWelcome,
  source,
  version,
}: {
  theme: ThemeChoice;
  dark: boolean;
  onThemeChange: (theme: ThemeChoice) => void;
  onShowWelcome: () => void;
  source: string;
  version: string;
}) {
  const styles = useStyles();

  // Что выбрать и что сказать — по правилу, а не по месту в вёрстке: `noticeShow`
  // отвечает и за то, что об ошибках выключателя нет.
  const chooseLevel = (next: SuccessLevel) => {
    setSuccessLevel(next);
    globalThis.localStorage?.setItem(NOTICE_KEY, next);
    setNoticeSaved(noticeShow("done", { success: next, atDesk: false }).said);
  };
  const [autostart, setAutostart] = useState<Autostart | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  // Уровень уведомлений об успехах (шаг 337). Хранится рядом с темой — в
  // localStorage: это выбор вида, а не данные дел, и в журнал ему не надо.
  const [successLevel, setSuccessLevel] = useState<SuccessLevel>(() => {
    const stored = globalThis.localStorage?.getItem(NOTICE_KEY);
    return stored === "none" || stored === "away" || stored === "always" ? stored : "away";
  });
  const [noticeSaved, setNoticeSaved] = useState<string | null>(null);

  // Состояние читаем из реестра, а не из своей памяти: «я включил» и «включено» —
  // разные утверждения, и показать надо второе.
  useEffect(() => {
    let alive = true;
    autostartStatus()
      .then((value) => {
        if (alive) setAutostart(value);
      })
      .catch((reason: unknown) => {
        if (alive) setAutostartError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggleAutostart = async (wanted: boolean) => {
    setAutostartBusy(true);
    setAutostartError(null);
    try {
      const next = wanted ? await autostartEnable() : await autostartDisable();
      setAutostart(next);
    } catch (reason) {
      setAutostartError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAutostartBusy(false);
    }
  };

  // Разделы, а не двадцать пунктов подряд. Порядок — по вопросу, с которым
  // человек сюда пришёл: «как выглядит», «что происходит при запуске», «что с
  // моими данными». Заголовок — `h3`: он младше заголовка экрана и старше
  // подписей внутри карточек, так что диктор и оглавление видят структуру.
  const section = (title: string) => (
    <Text as="h3" size={400} weight="semibold" className={styles.sectionTitle}>
      {title}
    </Text>
  );

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={700} weight="semibold">
          {t.settingsTitle}
        </Text>
        <Text className={styles.lead} block>
          {t.settingsLead}
        </Text>
      </div>

      {section(t.settingsSectionLook)}

      <div className={styles.card}>
        <div className={styles.row}>
          <div>
            <Text weight="semibold">{t.settingsTheme}</Text>
            <Text className={styles.muted} block>
              {theme === "system"
                ? t.settingsThemeSystem(dark)
                : dark
                  ? t.settingsThemeDark
                  : t.settingsThemeLight}
            </Text>
            {/*
              Шаг 186: высокий контраст и уменьшение движения — настройки системы,
              а не приложения. Человек должен **видеть**, что его настройку
              заметили: иначе он решит, что её проигнорировали, и уйдёт.
            */}
            <Text className={styles.muted} block role="status" aria-live="polite">
              {systemNote(
                askSystem((q) => globalThis.matchMedia?.(q).matches ?? false, dark),
              )}
            </Text>
          </div>
          {/* Три состояния, а не выключатель: «как в системе» — это не «светлая»
              и не «тёмная», и человек должен видеть, что он выбрал именно это. */}
          <div className={styles.row} role="radiogroup" aria-label={t.settingsTheme}>
            {(["light", "dark", "system"] as const).map((option) => (
              <Button
                key={option}
                size="small"
                appearance={theme === option ? "primary" : "subtle"}
                aria-pressed={theme === option}
                onClick={() => onThemeChange(option)}
              >
                {option === "light"
                  ? t.settingsThemeLight
                  : option === "dark"
                    ? t.settingsThemeDark
                    : t.settingsThemeSystemLabel}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {section(t.settingsSectionNotices)}

      <div className={styles.card}>
        <div>
          <Text weight="semibold" block>{t.settingsNoticeSuccess}</Text>
          {/* Об ошибках здесь нет выключателя нарочно: галочка «не сообщать об
              ошибках» значит «сломайся тихо». Сказано словами, а не умолчанием. */}
          <Text className={styles.muted} block>{t.settingsNoticeErrorsAlways}</Text>
        </div>
        <div className={styles.row} role="group" aria-label={t.settingsNoticeSuccess}>
          {levels().map((level) => (
            <Button
              key={level.value}
              appearance={successLevel === level.value ? "primary" : "subtle"}
              aria-pressed={successLevel === level.value}
              onClick={() => chooseLevel(level.value)}
            >
              {level.label}
            </Button>
          ))}
        </div>
        {/* Выбор объявляется и словами: после нажатия человек должен знать, что
            запомнилось, а не догадываться по подсветке кнопки. */}
        <Text className={styles.muted} block role="status" aria-live="polite">
          {noticeSaved === null ? levels().find((level) => level.value === successLevel)?.label ?? "" : `${t.settingsNoticeSaved}${noticeSaved}`}
        </Text>
      </div>

      {/* «Почему уведомление пришло» (шаг 84). Правило `noticePolicy`
          существовало и решало это верно — но человек видел только
          переключатель: почему об успехе молчат, почему об ошибке сообщат даже
          при «не сообщать» и что нельзя выключить вовсе — нигде не сказано.
          Молчащий выключатель читается как поломка. */}
      <div className={styles.card}>
        <div>
          <Text weight="semibold" block>{t.settingsNoticeWhyTitle}</Text>
          <Text className={styles.muted} block>{t.settingsNoticeWhyLead}</Text>
        </div>
        <ul className={styles.mutedList}>
          {levels().map((level) => (
            <li key={level.value}>
              <Text className={styles.muted} block>
                {level.label}: {noticeShow("done", { success: level.value, atDesk: false }).said}
              </Text>
            </li>
          ))}
        </ul>
        <Text className={styles.muted} block>
          {t.settingsNoticeCannotDisable}: {cannotDisable().join(", ")}
        </Text>
        {/* Пропуск — не успех и не ошибка, и это тоже стоит сказать: иначе
            «пропущено» в журнале выглядит как сбой. */}
        <Text className={styles.muted} block>
          {noticeShow("skipped", { success: successLevel, atDesk: false }).said}
        </Text>
      </div>

      {section(t.settingsSectionStart)}

      <div className={styles.card}>
        <div className={styles.row}>
          <div>
            <Text weight="semibold">{t.settingsAutostart}</Text>
            <Text className={styles.muted} block>
              {autostart ? (autostart.enabled ? t.settingsAutostartOn : t.settingsAutostartOff) : t.settingsAutostartReading}
            </Text>
            {autostart?.note ? (
              <Text className={styles.muted} block>
                {autostart.note}
              </Text>
            ) : null}
          </div>
          <div className={styles.row}>
            {/* Спиннер без слов был понятен только зрению. Строка «читаю
                состояние из реестра…» уже была в словаре — её и объявляем. */}
            {autostartBusy ? (
              <span role="status" aria-live="polite">
                <Spinner size="tiny" />
                <Text className={styles.muted}> {t.settingsAutostartReading}</Text>
              </span>
            ) : null}
            <Switch
              checked={autostart?.enabled ?? false}
              // Без прав администратора: запись идёт в HKCU. В браузере реестра
              // нет — выключатель честно недоступен, а не «включён и не работает».
              disabled={!isTauri() || autostartBusy || autostart === null}
              onChange={(_, data) => void toggleAutostart(data.checked)}
              aria-label={t.settingsAutostart}
            />
          </div>
        </div>
        {autostartError ? (
          <Text role="alert" aria-live="polite" className={styles.muted}>
            {t.settingsAutostartError(autostartError)}
          </Text>
        ) : null}
      </div>

      {/* Тихий старт — сразу после автозапуска: это одна тема «что будет при
          входе в Windows», и человек не должен искать вторую половину ниже. */}
      <StartupCard />

      {/* Назначение клавиши — с проверкой до сохранения (шаг 97). Раньше здесь
          стояла строка значения: «занята другой программой» человек узнавал
          только тогда, когда клавиша не срабатывала. */}
      <HotkeyCard />

      {/* Обновление — рядом с версией и источником: и то и другое про «что у меня
          стоит и откуда» (шаги 99–100). */}
      <UpdateCard />

      <div className={styles.card}>
        <div className={styles.row}>
          <Text weight="semibold">{t.settingsSource}</Text>
          <Text className={styles.mono}>{source}</Text>
        </div>
        <div className={styles.row}>
          <Text weight="semibold">{t.settingsVersion}</Text>
          {/* Как в боковом меню: версия с «v» в одном виде, а не в двух. */}
          <Text className={styles.mono}>v{version}</Text>
        </div>
        <div className={styles.row}>
          <Text weight="semibold">{t.settingsLogs}</Text>
          <Text className={styles.muted}>{t.settingsLogsDev}</Text>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.row}>
          <div>
            <Text weight="semibold">{t.settingsWelcome}</Text>
            <Text className={styles.muted} block>
              {t.settingsWelcomeHint}
            </Text>
          </div>
          <Button appearance="secondary" onClick={onShowWelcome}>
            {t.settingsWelcomeShow}
          </Button>
        </div>
      </div>

      {/* Размер текста — рядом с темой: это одна и та же просьба «мне так
          удобнее видеть», и искать её в двух местах человек не станет. */}
      <TextSizeCard />

      {section(t.settingsSectionData)}

      {/* Выравнивание исправлено: две карточки стояли с разным отступом, и одна
          из них выглядела подпунктом другой. */}
      <MemoryNote />
      {/* Список «что я о вас помню» — до резервных копий: сначала человек видит,
          что запомнено, и только потом — как это восстанавливают. */}
      <MemoryFacts />
      <MemoryBackups />
      <Diagnostics />
      {/* Помощь — рядом с диагностикой: и то и другое про «что приложить,
          когда разбираемся». Отдельным экраном она была бы третьим местом,
          куда надо догадаться зайти (шаг 109). */}
      <SupportCard />

      <DataPlaces />

      {/* Сон и выключение — рядом с самопроверкой: оба про «а что будет, когда
          я отойду» (шаг 65). */}
      <SleepCard />
      <MonitorCard />

      <SelfCheckCard />
      <RecentFailures />

      {/* Откат — часть настроек, а не отдельный экран: это редкое дело на случай
          «переложил не туда», и искать его должны там же, где всё про поведение. */}
      <UndoCard />
      <ResourceReportCard />

      {/* Удаление — последним: это единственное действие, которое может стереть
          память, и стоять оно должно там, где человек уже всё увидел (шаг 64). */}
      <UninstallCard />

      <div className={styles.card}>
        <Text weight="semibold">{t.settingsData}</Text>
        <Text className={styles.muted}>{t.settingsDataLead}</Text>
      </div>

      {/*
        Шаг 142: тихий старт бывает двух видов, и путать их нельзя. Тихо при
        входе в Windows — правильно: человек просил программу под рукой, а не
        окно. Тихо при двойном клике по ярлыку — неправильно: он нажал, чтобы
        увидеть окно, и ничего не произошло. Решение зависит **от способа
        запуска**, а не от настройки вообще.
      */}
      {(() => {
        const hows: readonly How[] = ["autostart", "shortcut", "secondRun", "update"];
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Тихий старт: окно или трей — по способу запуска
            </Text>
            {hows.map((how) => {
              const got = trayStart(how, true);
              return (
                <Text key={`tray-${how}`} className={styles.muted} block>
                  {`${how === "autostart" ? "вход в Windows" : how === "shortcut" ? "ярлык" : how === "secondRun" ? "второй запуск" : "после обновления"}: окно ${got.window ? "показываю" : "не показываю"} — ${got.said}`}
                </Text>
              );
            })}
            {/* Первый запуск показывается всегда: иначе непонятно, что установилось. */}
            <Text className={styles.muted} block>
              {`первый запуск: ${trayStart("autostart", true, true).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`если тихий старт выключен: ${trayStart("autostart", false).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`подсказка при тихом старте (сама закрывается через ${Math.round(HINT_MS / 1000)} с): ${hintText()}`}
            </Text>
            <Text className={styles.muted} block>
              {`четыре способа запуска проверены: ${trayCases().length} случая — и у каждого своё решение`}
            </Text>
            <Text className={styles.muted} block>
              {`чего тихий старт не делает: ${trayNotDo().join("; ")}`}
            </Text>
          </div>
        );
      })()}
    </div>
  );
}
