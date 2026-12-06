import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Design-review fallback: only loaded when the Electron preload bridge is absent.
if (!window.chatflow) (await import("./mock-bridge")).installMockBridge();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App bridge={window.chatflow} />
  </StrictMode>,
);
