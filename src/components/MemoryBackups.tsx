import { useCallback, useEffect, useState } from "react";
import { makeStyles, Text, tokens } from "@fluentui/react-components";
import { isTauri } from "../ipc";
import { t } from "../i18n/ru";
import { ErrorLine } from "./ErrorLine";
import { countUsable, firstUsable, label, points as restorePoints, when } from "../lib/restorePoint";

/** D-102, шаг 192: только просмотр; проверка структуры не подтверждает полноту копии. */
type BackupRow = {
  file: string;
  bytes: number;
  usable: boolean;
  problem: string;
};

const useStyles = makeStyles({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    flexWrap: "wrap",
  },
  grow: { flexGrow: 1 },
  muted: { color: tokens.colorNeutralForeground2 },
  size: { color: tokens.colorNeutralForeground3, fontVariantNumeric: "tabular-nums" },
  problem: { color: tokens.colorPaletteRedForeground1 },
});

/** Размер по-человечески: байты никому ничего не говорят. */
export function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} КБ`;
  return `${(kb / 1024).toFixed(1)} МБ`;
}

export function MemoryBackups() {
  const styles = useStyles();
  const [rows, setRows] = useState<BackupRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * Одно «сейчас» на весь список (шаг 155). Считать его в каждой строке значило
   * бы получить два разных «сейчас» в одном списке — и «сегодня» у одной копии
   * при «вчера» у другой, хотя обе сняты в один день.
   */
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    const ipc = await import("../ipc/tauri");
    setRows(await ipc.memoryBackups());
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void load().catch((reason: unknown) => setError(`Не удалось прочитать список копий: ${reason instanceof Error ? reason.message : String(reason)}`));
  }, [load]);

  if (!isTauri()) return null;

  // Шаг 155: точки — из имён, годность — из проверки ядра. Считаем один раз и
  // передаём дальше: трижды повторённое условие однажды разойдётся.
  const pointList = restorePoints((rows ?? []).map((row) => row.file));
  const usableAt = (file: string) => rows?.find((row) => row.file === file)?.usable === true;

  return (
    <div className={styles.card} aria-label={t.settingsBackups}>
      <Text weight="semibold">{t.settingsBackups}</Text>
      <Text className={styles.muted}>{t.settingsBackupsHint}</Text>

      {error ? <Text className={styles.problem} role="alert">{error}</Text> : null}
      {rows === null ? (!error ? <Text className={styles.muted}>Читаю список копий…</Text> : null) : rows.length === 0 ? (
        <Text className={styles.muted}>{t.settingsBackupsEmpty}</Text>
      ) : (
        <>
          {/*
            Шаг 155: возраст и имя копии видны, но восстановление отключено.
          */}
          <Text className={styles.muted}>
            {(() => {
              const best = firstUsable(pointList, usableAt);
              return best === null
                ? `${countUsable(pointList, usableAt)} · проверенных копий не найдено`
                : `${countUsable(pointList, usableAt)} · свежайшая годная: ${when(best, now)}`;
            })()}
          </Text>
          {rows.map((row) => (
          <div key={row.file} className={styles.row}>
            <Text className={styles.grow}>{label(pointList.find((point) => point.file === row.file) ?? { file: row.file, at: null }, now)}</Text>
            <Text className={styles.size}>{row.file.replace(/^memory-/, "").replace(/\.db$/, "")} · {humanBytes(row.bytes)}</Text>
            {!row.usable ? <ErrorLine className={styles.problem} text={row.problem || t.settingsBackupsBroken} /> : null}
          </div>
          ))}
        </>
      )}

    </div>
  );
}
