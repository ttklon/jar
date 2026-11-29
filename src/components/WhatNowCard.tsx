import { useState } from "react";
import { Button, makeStyles, Text, tokens } from "@fluentui/react-components";
import { lines, sources, type Screen } from "../lib/whatNowLive";

/**
 * «Покажи, что ты сейчас делаешь» (шаг 427).
 *
 * Правило `whatNow` было написано и не подключено. Человек ждёт, дело идёт, но
 * снаружи видно только «работаю» — и он либо ждёт молча, думая, что приложение
 * зависло, либо уходит.
 *
 * Кнопка, а не ещё одна карточка-сводка: «Что сейчас» уже отвечает всегда, и
 * второй постоянный блок повторял бы её. Здесь — ответ **по просьбе**, и он про
 * идущее дело: где оно, что делает и сколько осталось.
 *
 * Что кнопка не делает — и это важнее того, что делает: она **только читает**.
 * Ответ собирается из состояния, которое уже есть в экране, поэтому приходит
 * мгновенно и ничего в деле не меняет. Рядом с идущим делом нельзя ставить
 * кнопку, которая может его тронуть.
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
});

export function WhatNowCard({ screen, now = Date.now }: { screen: Screen; now?: () => number }) {
  const styles = useStyles();
  const [said, setSaid] = useState<string[] | null>(null);

  return (
    <div className={styles.card}>
      <Text weight="semibold" block>
        Что ты сейчас делаешь
      </Text>
      <Text className={styles.muted} block>
        {`отвечу по тому, что уже знаю: ${sources().join("; ")} — без запроса к модели`}
      </Text>
      <div>
        <Button
          size="small"
          appearance="subtle"
          onClick={() => setSaid(lines(screen, now()))}
        >
          покажи
        </Button>
      </div>
      {said !== null ? (
        <div role="status" aria-live="polite">
          {said.map((line) => (
            <Text key={line} block>
              {line}
            </Text>
          ))}
        </div>
      ) : null}
    </div>
  );
}
