// Test-only mocked IPC. This never opens SQLite or performs an external action.
import ReactDOM from "react-dom/client";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { mockIPC } from "@tauri-apps/api/mocks";
import { PlanReviewPanel } from "../src/components/PlanReviewPanel";

const state = {
  commands: [] as string[],
  reviewed: false,
};
const run = { kind: "plan", subject: "тестовая цель", started_ms: 1000, finished_ms: 2000, outcome: "stopped", session: "", steps: [{ position: 1, tool: "fixture", ok: false, reason: "симуляция", evidence: "" }] };
mockIPC((command, payload) => {
  state.commands.push(command);
  const args = payload as Record<string, unknown> | undefined;
  switch (command) {
    case "all_plans_needing_review":
      return { records: [{ run: { ...run, id: 6, finished_ms: null, outcome: "running", steps: [] }, snapshot: "running-snapshot" }], next_before: null };
    case "plans_needing_review":
      if (args?.goal !== "тестовая цель") return [];
      return [
        ...(state.reviewed ? [] : [{ run: { ...run, id: 5 }, snapshot: "test-snapshot" }]),
        { run: { ...run, id: 6, finished_ms: null, outcome: "running", steps: [] }, snapshot: "running-snapshot" },
      ];
    case "acknowledge_stopped_plan":
      if (args?.runId !== 5 || args?.snapshot !== "test-snapshot") throw new Error("unexpected simulated record");
      state.reviewed = true;
      return;
    default: throw new Error(`unexpected command ${command}`);
  }
});
(window as unknown as { reviewSimulation: typeof state }).reviewSimulation = state;
ReactDOM.createRoot(document.getElementById("root")!).render(<FluentProvider theme={webLightTheme}><PlanReviewPanel /></FluentProvider>);
