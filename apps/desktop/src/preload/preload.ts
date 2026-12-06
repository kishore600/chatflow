// Sandboxed preload (bundled to CJS). Exposes exactly `window.chatflow: ChatFlowBridge`.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopCommand } from "@chatflow/messaging";
import type { ReadingMode } from "@chatflow/shared-types";
import {
  IPC,
  type ChatFlowBridge,
  type DesktopSettings,
  type DesktopState,
  type MainSection,
  type ShortcutAction,
} from "../shared/bridge";

const bridge: ChatFlowBridge = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  onState(callback: (state: DesktopState) => void) {
    const listener = (_event: IpcRendererEvent, state: DesktopState) => callback(state);
    ipcRenderer.on(IPC.state, listener);
    return () => {
      ipcRenderer.removeListener(IPC.state, listener);
    };
  },

  sendCommand: (command: DesktopCommand) => ipcRenderer.invoke(IPC.sendCommand, command),
  getConversationIndex: () => ipcRenderer.invoke(IPC.sendCommand, { type: "GET_CONVERSATION_INDEX" }),
  listBookmarks: () => ipcRenderer.invoke(IPC.sendCommand, { type: "LIST_BOOKMARKS" }),
  setReadingMode: (mode: ReadingMode) => ipcRenderer.invoke(IPC.sendCommand, { type: "SET_READING_MODE", mode }),

  startPairing: () => ipcRenderer.invoke(IPC.startPairing),
  cancelPairing: () => ipcRenderer.invoke(IPC.cancelPairing),
  unpairDevice: (deviceId: string) => ipcRenderer.invoke(IPC.unpairDevice, deviceId),

  updateSettings: (patch: Partial<Omit<DesktopSettings, "shortcuts">>) => ipcRenderer.invoke(IPC.updateSettings, patch),
  setShortcut: (action: ShortcutAction, accelerator: string) => ipcRenderer.invoke(IPC.setShortcut, action, accelerator),
  resetShortcuts: () => ipcRenderer.invoke(IPC.resetShortcuts),

  exportData: () => ipcRenderer.invoke(IPC.exportData),
  deleteAllData: () => ipcRenderer.invoke(IPC.deleteAllData),
  getDiagnostics: () => ipcRenderer.invoke(IPC.getDiagnostics),

  panel: {
    toggle: () => ipcRenderer.invoke(IPC.panelToggle),
    hide: () => ipcRenderer.invoke(IPC.panelHide),
    setCollapsed: (collapsed: boolean) => ipcRenderer.invoke(IPC.panelSetCollapsed, collapsed),
  },
  openMainWindow: (section?: MainSection) => ipcRenderer.invoke(IPC.openMainWindow, section),
};

contextBridge.exposeInMainWorld("chatflow", bridge);
