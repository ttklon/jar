import { useEffect, useState } from "react";
import { memoryRuns } from "../ipc";
import type { Running } from "./runningGlobally";
import { GONE_MS, lastSeen, line, markSeen, missed, when } from "./missedWhileAway";

/** Глобальная плашка читает только десять последних запусков, а не всю историю. */
export function useRunningHistory() {
  const [running, setRunning] = useState<readonly Running[]>([]);
  const [waitingFor, setWaitingFor] = useState(0);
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
          const live = runs
            .filter((run) => run.outcome === "running")
            .map((run) => ({
              what: run.subject,
              done: run.steps.filter((step) => step.ok).length,
              total: run.steps.length,
              waiting: run.steps.length > 0 && run.steps.every((step) => !step.ok && step.reason !== ""),
              cancellable: true,
            }));
          setRunning(live);
          const oldest = runs
            .filter((run) => run.outcome === "running")
            .reduce<number>((min, run) => Math.min(min, run.started_ms), Number.POSITIVE_INFINITY);
          setWaitingFor(Number.isFinite(oldest) ? Math.max(0, Math.round((Date.now() - oldest) / 60_000)) : 0);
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

  return { running: readState === "ready" ? running : [], waitingFor, readState, missedLine, dismissMissed: () => setMissedLine("") };
}
