// Test-only mock IPC: no SQLite and no actual backup or repair.
import ReactDOM from "react-dom/client";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { mockIPC } from "@tauri-apps/api/mocks";
import { MemoryBackups } from "../src/components/MemoryBackups";
import { MemoryNote } from "../src/components/MemoryNote";
import { SelfCheckCard } from "../src/screens/SelfCheck";
const state = { commands: [] as string[] };
mockIPC((command) => {
  state.commands.push(command);
  switch (command) {
    case "app_status": return { memory_note: "симуляция: база недоступна", memory_repair_allowed: true, backup_note: "симуляция: снимок при запуске не создан" };
    case "memory_backups": {
      const mode = new URLSearchParams(window.location.search).get("backup");
      if (mode === "error") throw new Error("симуляция: папка копий недоступна");
      if (mode === "sidecar") return [{ file: "memory-20200101-000000-v1.db", bytes: 1000, usable: false, problem: "симуляция: рядом с копией остался SQLite-журнал" }];
      return [{ file: "memory-20200101-000000-v1.db", bytes: 1000, usable: true, problem: "" }];
    }
    case "self_check": return [{ name: "память", passed: false, detail: "симуляция: база повреждена", promise: "память", risk: "история недоступна", ms: 1 }];
    default: throw new Error(`unexpected simulated command ${command}`);
  }
});
(window as unknown as { memorySafetySimulation: typeof state }).memorySafetySimulation = state;
ReactDOM.createRoot(document.getElementById("root")!).render(<FluentProvider theme={webLightTheme}><MemoryNote /><MemoryBackups /><SelfCheckCard /></FluentProvider>);
