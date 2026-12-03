import { describe, expect, it } from "vitest";
import { completePlanReport } from "./planReport";
import type { Plan, PlanReport } from "../ipc";

// D-099, шаг 190: даже корректный отчёт не доказывает внешнего эффекта.
const plan: Plan = { goal: "цель", steps: [{ registry: "a" }, { registry: "b" }] };
const good: PlanReport = { goal: "цель", stopped: null, run_id: 1, sight: null, steps: [
  { position: 1, registry: "a", status: "ok", reason: "", evidence: "", duration_ms: 0 },
  { position: 2, registry: "b", status: "ok", reason: "", evidence: "", duration_ms: 0 },
] };
describe("D-099: согласованность отчёта и плана", () => {
  it("принимает лишь все позиции и статусы в порядке плана", () => {
    expect(completePlanReport(plan, good)).toBe(true);
    for (const report of [
      { ...good, steps: [] },
      { ...good, steps: good.steps.slice(0, 1) },
      { ...good, steps: [...good.steps, good.steps[0]!] },
      { ...good, steps: [good.steps[1]!, good.steps[0]!] },
      { ...good, steps: [good.steps[0]!, { ...good.steps[1]!, registry: "other" }] },
      { ...good, steps: [good.steps[0]!, { ...good.steps[1]!, status: "failed" as const }] },
      { ...good, stopped: "отмена" },
      { ...good, steps: null },
      null,
    ]) expect(completePlanReport(plan, report as PlanReport | null)).toBe(false);
    expect(completePlanReport({ steps: [] }, { ...good, steps: [] })).toBe(false);
  });
});
