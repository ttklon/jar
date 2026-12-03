import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, makeStyles, Text, tokens } from "@fluentui/react-components";
import { acknowledgeStoppedPlan, allPlansNeedingReview, isTauri, plansNeedingReview } from "../ipc";
import type { PlanReviewCandidate } from "../ipc";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "10px", maxWidth: "96ch", padding: "16px", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge },
  note: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
  card: { display: "flex", flexDirection: "column", gap: "8px", padding: "12px", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  error: { color: tokens.colorPaletteRedForeground2 },
  form: { display: "flex", gap: "8px", flexWrap: "wrap" },
});

/** D-096, шаг 188: решение человека — отметка о записи, не запуск и не проверка мира. */
export function PlanReviewPanel() {
  const styles = useStyles();
  const [goal, setGoal] = useState("");
  const [records, setRecords] = useState<PlanReviewCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"goal" | "all">("goal");
  const [before, setBefore] = useState<number | null>(null);
  const [history, setHistory] = useState<(number | null)[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  // D-098, шаг 189: страницы читаются заново; отказы не становятся пустыми списками.
  const load = async (view: "goal" | "all", text: string, cursor: number | null) => {
    const current = ++request.current;
    setBusy(true); setError(null); setRecords(null); setSelected(null); setChecked(false); setNextBefore(null);
    try {
      const page = view === "all"
        ? await allPlansNeedingReview(cursor)
        : { records: await plansNeedingReview(text), next_before: null };
      if (request.current === current) {
        setMode(view); setBefore(cursor); setRecords(page.records); setNextBefore(page.next_before);
      }
    } catch (reason) {
      if (request.current === current) setError(`Не удалось прочитать записи: ${reason instanceof Error ? reason.message : String(reason)}`);
    } finally {
      if (request.current === current) setBusy(false);
    }
  };

  const acknowledge = async (candidate: PlanReviewCandidate) => {
    if (!checked || selected !== candidate.run.id || busy) return;
    const current = ++request.current;
    setBusy(true); setError(null); setMessage(null); setChecked(false); setSelected(null);
    try {
      await acknowledgeStoppedPlan(candidate.run.id, candidate.snapshot);
      if (request.current !== current) return;
      setMessage("Решение записано для этой записи. Другие записи могут продолжать блокировать цель. Ничего не запускалось.");
      // Обновляем весь список: отметка одного запуска не снимает остальные блокировки.
      await load(mode, goal, before);
    } catch (reason) {
      if (request.current !== current) return;
      setRecords(null);
      setError(`Решение не подтверждено: ${reason instanceof Error ? reason.message : String(reason)}. Снова прочитайте записи; не запускайте повтор вслепую.`);
      setBusy(false);
    }
  };

  return (
    <section className={styles.root} aria-label="Проверка остановленных планов">
      <Text as="h3" size={500} weight="semibold">Проверка остановленных планов</Text>
      <Text className={styles.note}>Найдите записи по точной цели или просмотрите все блокирующие записи. История может не содержать параметры и все изменения: самостоятельно проверьте файлы, приложения и последствия, прежде чем разрешать новый запуск. Отметка не отменяет действия и не доказывает результат.</Text>
      {!isTauri() ? <Text className={styles.note}>В браузере память приложения недоступна.</Text> : null}
      <form className={styles.form} onSubmit={(event) => { event.preventDefault(); setMessage(null); setHistory([]); void load("goal", goal, null); }}>
        <Input aria-label="Цель плана для проверки" value={goal} disabled={busy || !isTauri()} onChange={(_event, data) => { request.current++; setGoal(data.value); setRecords(null); setSelected(null); setChecked(false); setError(null); setMessage(null); }} />
        <Button type="submit" disabled={busy || !goal.trim() || !isTauri()}>Найти записи</Button>
      </form>
      <Button disabled={busy || !isTauri()} onClick={() => { setMessage(null); setHistory([]); void load("all", goal, null); }}>Показать блокирующие записи по всем целям</Button>
      {busy ? <Text role="status">Читаю или сохраняю решение…</Text> : null}
      {error ? <Text role="alert" className={styles.error}>{error}</Text> : null}
      {message ? <Text role="status">{message}</Text> : null}
      {records?.length === 0 ? <Text>{mode === "goal" ? "Блокирующих записей по этой точной цели не найдено." : "На этой странице блокирующих записей нет."} Это не доказывает, что изменений не было.</Text> : null}
      {records && mode === "all" ? <Text className={styles.note}>Список меняется со временем: новые записи могут появиться на первой странице. После проверки обновите список с начала.</Text> : null}
      {records && mode === "goal" && records.length >= 100 ? <Text className={styles.note}>Показаны не более 100 записей; после рассмотрения перечитайте список.</Text> : null}
      {records?.map((candidate) => {
        const run = candidate.run;
        return (
          <div className={styles.card} key={run.id}>
            <Text weight="semibold">{`Запуск ${run.id}: ${run.subject}`}</Text>
            <Text className={styles.note}>{`Начат: ${new Date(run.started_ms).toLocaleString("ru-RU")}. Итог: ${run.outcome}.`}</Text>
            <Text className={styles.note}>{run.finished_ms === null ? "Запуск не завершён: он может ещё работать. Разрешить его повтор здесь нельзя." : `Завершён: ${new Date(run.finished_ms).toLocaleString("ru-RU")}.`}</Text>
            {run.steps.length === 0 ? <Text className={styles.note}>Шаги не записаны; это не доказывает отсутствия изменений.</Text> : (
              <ul>{run.steps.map((step, index) => <li key={`${step.position}-${index}`}>{`Шаг ${step.position}: ${step.tool}; ${step.ok ? "отчитался об успехе" : "ошибка или отмена"}${step.reason ? `; ${step.reason}` : ""}${step.evidence ? `; ${step.evidence}` : ""}`}</li>)}</ul>
            )}
            {run.finished_ms !== null ? selected === run.id ? (
              <>
                <Checkbox checked={checked} disabled={busy} onChange={(_event, data) => setChecked(data.checked === true)} label="Я проверил изменения и понимаю, что повтор может снова изменить данные" />
                <div className={styles.form}>
                  <Button disabled={!checked || busy} onClick={() => { void acknowledge(candidate); }}>Разрешить новый запуск для этой записи</Button>
                  <Button disabled={busy} onClick={() => { setSelected(null); setChecked(false); }}>Отмена</Button>
                </div>
              </>
            ) : <Button disabled={busy} onClick={() => { setSelected(run.id); setChecked(false); }}>Рассмотреть запись {run.id}</Button> : null}
          </div>
        );
      })}
      {records && mode === "all" ? <div className={styles.form}>
        <Button disabled={busy || history.length === 0} onClick={() => {
          const previous = history[history.length - 1] ?? null;
          setHistory(history.slice(0, -1)); setMessage(null); void load("all", goal, previous);
        }}>Предыдущая страница</Button>
        <Button disabled={busy || nextBefore === null} onClick={() => {
          if (nextBefore === null) return;
          setHistory([...history, before]); setMessage(null); void load("all", goal, nextBefore);
        }}>Следующая страница</Button>
      </div> : null}
    </section>
  );
}
