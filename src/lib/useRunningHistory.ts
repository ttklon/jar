import { useEffect, useState } from "react";
import { memoryRuns } from "../ipc";
import type { RunRecord } from "../ipc";
import { GONE_MS, lastSeen, line, markSeen, missed, when } from "./missedWhileAway";

/** Глобальная плашка читает только десять последних запусков, а не всю историю. */
export function useRunningHistory() {
  const [unfinished, setUnfinished] = useState<readonly RunRecord[]>([]);
  const [inconsistent, setInconsistent] = useState<readonly RunRecord[]>([]);
  const [atLimit, setAtLimit] = useState(false);
  const [readState, setReadState] = useState<"loading" | "ready" | "error">("loading");
  const [missedLine, setMissedLine] = useState("");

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

          const storage = globalThis.localStorage ?? null;
          const seen = lastSeen(storage) ?? 0;
          const got = missed(runs, seen);
          const away = seen === 0 ? GONE_MS + 1 : Date.now() - seen;
          if (when(away, got).say) {
            setMissedLine(line(got));
            markSeen(storage, Date.now());
          }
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
    readState, missedLine, dismissMissed: () => setMissedLine(""),
  };
}
