import type { Plan, PlanReport } from "../ipc";

/** D-099: согласованная запись — не доказательство результата во внешнем мире. */
export function completePlanReport(plan: Pick<Plan, "steps">, report: PlanReport | null | undefined): boolean {
  if (!report || report.stopped !== null || !Array.isArray(plan.steps) || plan.steps.length === 0 || !Array.isArray(report.steps) || report.steps.length !== plan.steps.length) return false;
  return plan.steps.every((step, index) => {
    const actual = report.steps[index];
    return typeof step?.registry === "string" && step.registry.trim().length > 0 && actual?.position === index + 1 &&
      typeof actual.registry === "string" && actual.registry === step.registry.trim() && actual.status === "ok";
  });
}

export const UNCONFIRMED_REPORT = "отчёт не подтверждает выполнение всех шагов. Действия могли изменить данные; проверьте результат и историю перед повтором";
