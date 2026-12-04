import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// D-089: source contract complements SQLite tests; it is not a real external action.
const source = readFileSync(new URL("../../src-tauri/src/ipc.rs", import.meta.url), "utf8");
const plan = source.slice(source.indexOf("pub async fn run_plan("), source.indexOf("pub fn cancel_tool(", source.indexOf("pub async fn run_plan(")));

describe("plan recovery wiring", () => {
  // D-091/D-093: both checks precede any external action.
  it("refuses fallback memory and checks the plan atomically before execution", () => {
    const requireMemory = plan.indexOf("plan::require_real_memory(inner.memory_note.is_some())?");
    const start = plan.indexOf("start_plan_checked(");
    expect(requireMemory).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(requireMemory);
    expect(plan.indexOf("plan::remember")).toBeGreaterThan(start);
    expect(plan.indexOf("spawn_blocking")).toBeGreaterThan(start);
    const checkpoint = source.slice(source.indexOf("pub async fn plan_checkpoint("), source.indexOf("pub async fn run_plan("));
    expect(checkpoint).toContain("plan::require_real_memory(state.inner.memory_note.is_some())?");
  });
  // D-096: wiring checks complement SQLite and UI tests; they are not real actions.
  it("does not use fallback memory for review and registers the exact commands", () => {
    for (const name of ["plans_needing_review", "all_plans_needing_review", "acknowledge_stopped_plan"]) {
      const begin = source.indexOf(`pub async fn ${name}(`);
      const end = source.indexOf("\n}", begin);
      expect(begin).toBeGreaterThan(-1);
      expect(source.slice(begin, end)).toContain("plan::require_real_memory(inner.memory_note.is_some())?");
      expect(readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8")).toContain(`ipc::${name},`);
    }
  });
  // D-111/D-112, шаг 199: статическая проверка соединения путей, не запуск IPC.
  it("routes fallback to isolated memory and rejects history and fact IPC", () => {
    const lib = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
    expect(lib).toContain("Memory::open_ephemeral()");
    expect(lib).not.toContain('join("zshelper-memory.db")');
    expect(lib).toContain("if !app_dir_available");
    for (const name of ["memory_runs", "search_episodes", "facts", "remember_fact", "forget_fact"]) {
      const begin = source.indexOf(`fn ${name}(`);
      const end = source.indexOf("\n}", begin);
      expect(begin).toBeGreaterThan(-1);
      expect(source.slice(begin, end)).toContain("require_available_memory(state.inner.memory_note.is_some())?");
    }
    const backups = source.slice(source.indexOf("pub fn memory_backups("), source.indexOf("/// D-102: замена"));
    expect(backups).toContain("if !state.inner.app_dir_available");
  });
  // D-102, шаг 192: все три IPC-пути отказывают до замены файла.
  it("does not restore or rebuild a database through the live IPC", () => {
    const restore = source.slice(source.indexOf("pub async fn memory_restore("), source.indexOf("/// Сказать человеку словами"));
    const repairMemory = source.slice(source.indexOf("pub async fn repair_memory("), source.indexOf("/// Что сеть на самом деле"));
    const repair = source.slice(source.indexOf("pub async fn repair("), source.indexOf("/// ", source.indexOf("pub async fn repair(") + 1000));
    expect(restore).toContain("Err(memory_replacement_disabled())");
    expect(repairMemory).toContain("Err(memory_replacement_disabled())");
    expect(repair).toContain('"rewrite-memory" => Err(memory_replacement_disabled())');
    expect(restore + repairMemory + repair).not.toMatch(/backup::restore|memory::rebuild/);
  });
  it("validates a requested resume point before writing or executing", () => {
    const check = plan.indexOf("plan::verified_start(from_step)?");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(plan.indexOf("start_plan_checked("));
    expect(check).toBeLessThan(plan.indexOf("spawn_blocking"));
  });
  it("requires the run record before starting a worker", () => {
    const begin = plan.indexOf("start_plan_checked(");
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
  // D-095: an executor error does not prove an action had no effect.
  it("warns that a failed step may already have changed data", () => {
    expect(plan).toContain("шаг {position} завершился с ошибкой");
    expect(plan).toContain("Действие могло изменить данные; проверьте результат перед повтором");
  });
  it("does not silently ignore the final record failure", () => {
    expect(plan).toContain(".finish_plan_checked(run_id, &expected)");
    expect(plan).toContain("finished.map_err(");
    expect(plan).toContain("итог запуска не подтверждён");
  });
});
