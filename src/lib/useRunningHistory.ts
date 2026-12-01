import { useEffect, useState } from "react";
import { memoryRuns } from "../ipc";
import type { RunRecord } from "../ipc";

/** Глобальная плашка читает только десять последних запусков, а не всю историю. */
export function useRunningHistory() {
  const [unfinished, setUnfinished] = useState<readonly RunRecord[]>([]);
  const [inconsistent, setInconsistent] = useState<readonly RunRecord[]>([]);
  const [atLimit, setAtLimit] = useState(false);
  const [readState, setReadState] = useState<"loading" | "ready" | "error">("loading");
  const [history, setHistory] = useState<readonly RunRecord[]>([]);

  useEffect(() => {
    let stopped = false;
    let sequence = 0;
    let applied = 0;
    const tick = () => {
      if (stopped || document.visibilityState === "hidden") return;
      const request = ++sequence;
      void memoryRuns(10)
        .then((runs) => {
          if (stopped || document.visibilityState === "hidden" || request <= applied) return;
          applied = request;
          // История не сообщает, работает ли процесс или ожидается подтверждение.
          // При сбое строка может остаться без завершения и после перезапуска.
          setUnfinished(runs.filter((run) => run.finished_ms === null));
          setInconsistent(runs.filter((run) => run.finished_ms !== null && run.outcome === "running"));
          setAtLimit(runs.length >= 10);
          setReadState("ready");

          // Снимок не подтверждает, что человек отсутствовал или что он прочитал записи.
          setHistory(runs);
        })
        .catch(() => {
          if (stopped || document.visibilityState === "hidden" || request <= applied) return;
          applied = request;
          setReadState("error");
        });
    };
    const visibilityChanged = () => {
      // Ни один ответ, запрошенный до скрытия вкладки, не описывает возвращение.
      applied = ++sequence;
      setReadState("loading");
      if (document.visibilityState !== "hidden") tick();
    };
    tick();
    const timer = globalThis.setInterval(tick, 5000);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      stopped = true;
      globalThis.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, []);

  return {
    unfinished: readState === "ready" ? unfinished : [],
    inconsistent: readState === "ready" ? inconsistent : [],
    atLimit: readState === "ready" && atLimit,
    history: readState === "ready" ? history : [],
    readState,
  };
}
