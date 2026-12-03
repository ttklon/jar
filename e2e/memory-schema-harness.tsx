// UI/IPC fixture only: no SQLite database and no restoration.
import ReactDOM from "react-dom/client";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { mockIPC } from "@tauri-apps/api/mocks";
import { MemoryNote } from "../src/components/MemoryNote";
const state = { commands: [] as string[] };
mockIPC((command) => {
  state.commands.push(command);
  if (command === "app_status") return {
    memory_note: "схема памяти 4 новее поддерживаемой 3; откройте совместимую версию. Автоматический ремонт отключён.",
    memory_repair_allowed: false,
  };
  throw new Error(`unexpected simulated command ${command}`);
});
(window as unknown as { schemaSimulation: typeof state }).schemaSimulation = state;
ReactDOM.createRoot(document.getElementById("root")!).render(<FluentProvider theme={webLightTheme}><MemoryNote /></FluentProvider>);
