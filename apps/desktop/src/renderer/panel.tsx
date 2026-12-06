import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PanelApp } from "./PanelApp";
import "./styles.css";

// Design-review fallback: only loaded when the Electron preload bridge is absent.
if (!window.chatflow) (await import("./mock-bridge")).installMockBridge();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PanelApp bridge={window.chatflow} />
  </StrictMode>,
);
