import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app";
import { Widget } from "./Widget";
import { StartupBoundary } from "./components/StartupBoundary";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("нет #root в index.html");

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <StartupBoundary>
      {new URLSearchParams(window.location.search).has("widget") ? <Widget /> : <App separatePanel />}
    </StartupBoundary>
  </React.StrictMode>,
);
