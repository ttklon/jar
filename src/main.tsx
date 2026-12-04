import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app";
import { StartupBoundary } from "./components/StartupBoundary";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("нет #root в index.html");

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <StartupBoundary>
      <App />
    </StartupBoundary>
  </React.StrictMode>,
);
