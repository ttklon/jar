import { useState } from "react";
import { FluentProvider, webDarkTheme } from "@fluentui/react-components";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./ipc";
import { Voice } from "./screens/Voice";

/** One persistent conversation webview. Hiding it must not destroy pending work. */
export function Widget() {
  const [error, setError] = useState<string | null>(null);
  const setup = () => {
    if (!isTauri()) {
      window.open("/", "_blank");
      return;
    }
    void invoke("open_setup").catch((reason: unknown) => setError(String(reason)));
  };
  return (
    <FluentProvider theme={webDarkTheme} style={{ minHeight: "100vh", padding: "14px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong>ZShelper</strong>
        <button type="button" onClick={setup}>Настройка</button>
      </header>
      {!isTauri() ? <p role="note">Предпросмотр в браузере: системный трей и глобальные клавиши здесь недоступны.</p> : null}
      {error ? <p role="alert">Не удалось открыть настройки: {error}</p> : null}
      <Voice simple widget onOpen={setup} />
    </FluentProvider>
  );
}
