import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// D-089: source contract complements SQLite tests; it is not a real external action.
const source = readFileSync(new URL("../../src-tauri/src/ipc.rs", import.meta.url), "utf8");
const plan = source.slice(source.indexOf("pub async fn run_plan("), source.indexOf("pub fn cancel_tool(", source.indexOf("pub async fn run_plan(")));

describe("plan recovery wiring", () => {
  it("validates a requested resume point before writing or executing", () => {
    const check = plan.indexOf("plan::verified_start(from_step)?");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(plan.indexOf('start_run_in("plan"'));
    expect(check).toBeLessThan(plan.indexOf("spawn_blocking"));
  });
  it("requires the run record before starting a worker", () => {
    const begin = plan.indexOf("start_run_in(\"plan\"");
    const worker = plan.indexOf("spawn_blocking");
    expect(begin).toBeGreaterThan(-1);
    expect(worker).toBeGreaterThan(begin);
    expect(plan.slice(begin, worker)).toContain("план не запущен: не удалось записать запуск");
    expect(plan.slice(begin, worker)).toMatch(/map_err\([\s\S]*?\?;/);
  });
  it("propagates a failed step write before the next step and reports possible effects", () => {
    const worker = plan.indexOf("spawn_blocking");
    const record = plan.indexOf(".add_step(", worker);
    const report = plan.indexOf("steps.push(PlanStepRun", record);
    expect(record).toBeGreaterThan(worker);
    expect(report).toBeGreaterThan(record);
    expect(plan.slice(record, report)).toContain("мог изменить данные");
    expect(plan.slice(record, report)).toMatch(/map_err\([\s\S]*?\?;/);
  });
  it("does not silently ignore the final record failure", () => {
    expect(plan).toContain(".finish_run(run_id, summary).map_err(");
    expect(plan).toContain("итог запуска не подтверждён");
  });
});
