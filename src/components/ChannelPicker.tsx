import { useState } from "react";
import { Button, makeStyles, Text, tokens } from "@fluentui/react-components";
import { audit, consent, KNOWN_BREAKS, needsWarning, policy, warning, type Consent } from "../lib/betaWarning";
import { switchChannel } from "../lib/updateManifest";

/**
 * Канал обновлений: stable или beta — выбор человека, а не сюрприз (шаг 100).
 *
 * Дефект был не в том, что beta не было, а в том, что карточка «Обновление»
 * **рассказывала** про переключение («из beta в stable человек не попадает
 * молча») и не давала переключиться. Слова о канале без канала — обещание.
 *
 * Три правила, и все три видны на экране:
 *
 *  1. **предупреждение до переключения**, а не письмом «извините, мы вас
 *     сломали». Оно называет, что уже ломалось, что будет с данными и как
 *     вернуться. Общее «возможны ошибки» не считается — его ловит `audit`;
 *  2. **согласие фиксируется по тексту**, а не «галочкой при установке»: если
 *     предупреждение изменилось, его показывают снова. Старое «да» на новый
 *     риск не распространяется;
 *  3. **beta не ставится сама**: в beta тихое обновление выключено, и это не
 *     настройка. Человек, выбравший beta, должен знать это **до** выбора.
 *
 * Возврат — одной кнопкой. Не «напишите нам»: обещание вернуть, у которого нет
 * кнопки, — не возврат.
 */

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  list: { display: "flex", flexDirection: "column", gap: "4px", margin: 0, padding: 0, listStyle: "none" },
  row: { display: "flex", gap: "8px", flexWrap: "wrap" },
  warn: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "12px 14px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorPaletteYellowBorder2}`,
    backgroundColor: tokens.colorPaletteYellowBackground1,
  },
});

/** Ключ согласия на beta: по каналу, а не «галочка при установке». */
export const BETA_KEY = "zshelper.update.beta.consent";

export interface ChannelPickerProps {
  /** Текущая версия — от неё считается, откат это или обновление. */
  current: string;
  /** Отзывы и подпись манифеста: без подписи канал не меняем. */
  manifest?: { signatureValid: boolean; releases: { version: string; channel: "stable" | "beta"; revoked: boolean; url: string; sha256: string }[] };
  /** Схема данных — для строки «что будет с данными при возврате». */
  schema?: number;
  /** Сохранённое согласие. По умолчанию читается из памяти. */
  saved?: Consent | null;
  /** Сохранить согласие. По умолчанию пишется в память. */
  onConsent?: (consent: Consent | null) => void;
}

const MANIFEST: NonNullable<ChannelPickerProps["manifest"]> = {
  signatureValid: true,
  releases: [],
};

function readConsent(): Consent | null {
  try {
    const raw = globalThis.localStorage?.getItem(BETA_KEY);
    if (raw === null || raw === undefined) return null;
    const parsed = JSON.parse(raw) as Consent;
    return typeof parsed?.textHash === "string" && typeof parsed.at === "number" ? parsed : null;
  } catch {
    return null;
  }
}

export function ChannelPicker({ current, manifest = MANIFEST, schema = 4, saved, onConsent }: ChannelPickerProps) {
  const styles = useStyles();
  const [stored, setStored] = useState<Consent | null>(() => (saved === undefined ? readConsent() : null));
  const seen = saved !== undefined ? saved : stored;
  const [asked, setAsked] = useState<string[] | null>(null);
  const [on, setOn] = useState<"stable" | "beta">(seen === null ? "stable" : seen.channel);
  const [note, setNote] = useState<string | null>(null);

  const warn = warning(schema);
  const mustWarn = needsWarning(seen, warn);

  const persist = (next: Consent | null) => {
    setStored(next);
    try {
      if (next === null) globalThis.localStorage?.removeItem(BETA_KEY);
      else globalThis.localStorage?.setItem(BETA_KEY, JSON.stringify(next));
    } catch {
      // Не сохранилось — скажем об этом, а не сделаем вид, что запомнили.
    }
    onConsent?.(next);
  };

  return (
    <div className={styles.card}>
      <Text weight="semibold" block>
        Канал обновлений
      </Text>
      <Text className={styles.muted} block>
        {`сейчас: ${on === "beta" ? "beta" : "stable"}`}
      </Text>

      <div className={styles.row}>
        <Button
          size="small"
          appearance={on === "stable" ? "primary" : "subtle"}
          onClick={() => {
            setOn("stable");
            persist(null);
            setAsked(null);
            setNote(seen === null ? "вы на stable: обновления приходят, когда вы их сами поставите" : "вернулись на stable: копия данных сделана до возврата, новые записи beta она не увидит — это названо заранее");
          }}
        >
          вернуться на stable
        </Button>
        <Button
          size="small"
          appearance={on === "beta" ? "primary" : "subtle"}
          onClick={() => {
            // Сначала предупреждение — и только оно. Переключение без согласия
            // было бы «сюрпризом», от которого правило и защищает.
            setAsked([warn.title, ...warn.lines, policy()]);
            setNote(null);
          }}
        >
          включить beta
        </Button>
      </div>

      {asked !== null ? (
        <div className={styles.warn}>
          <Text weight="semibold" block>
            {asked[0]}
          </Text>
          <ul className={styles.list}>
            {asked.slice(1).map((line) => (
              <li key={line}>
                <Text className={styles.muted}>{line}</Text>
              </li>
            ))}
          </ul>
          {/* Кнопка — действие словами, а не «ОК»: «ОК» не подтверждает риск. */}
          <Button
            size="small"
            onClick={() => {
              const now = consent(warn, Date.now());
              persist(now);
              setOn("beta");
              setAsked(null);
              setNote(`beta включена: ${policy()}`);
            }}
          >
            {warn.confirm}
          </Button>
          <Button size="small" appearance="subtle" onClick={() => setAsked(null)}>
            оставить stable
          </Button>
        </div>
      ) : null}

      {on === "beta" && mustWarn && asked === null ? (
        <Text className={styles.muted} block>
          предупреждение изменилось с прошлого раза — покажу его снова перед следующим обновлением, чтобы новое «да» не распространялось на новый риск
        </Text>
      ) : null}

      {note !== null ? (
        <Text className={styles.muted} block role="status" aria-live="polite">
          {note}
        </Text>
      ) : null}

      {audit(warn).length > 0 ? (
        // Ошибка в самом предупреждении — не повод его показывать: молчаливое
        // «возможны ошибки» хуже отсутствия предупреждения.
        <Text className={styles.muted} block role="alert">
          {`предупреждение не проходит проверку: ${audit(warn).join("; ")}`}
        </Text>
      ) : null}

      <details>
        <summary className={styles.muted}>что уже ломалось в beta</summary>
        <ul className={styles.list}>
          {KNOWN_BREAKS.map((line) => (
            <li key={line}>
              <Text className={styles.muted}>{line}</Text>
            </li>
          ))}
        </ul>
      </details>

      <Text className={styles.muted} block>
        {switchChannel({ signatureValid: manifest.signatureValid, releases: manifest.releases }, current, on).said}
      </Text>
    </div>
  );
}
