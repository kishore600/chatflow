// IPC handlers. Every call checks the sender is one of our renderer pages (top frame) and
// validates its arguments; renderers are not trusted to send well-formed data.
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { parseDesktopCommand } from "@chatflow/messaging";
import { IPC } from "../../shared/bridge";
import { isTrustedRendererUrl, type RendererLocation } from "../renderer-urls";
import { AcceleratorInputSchema, MainSectionSchema, SettingsPatchSchema, ShortcutActionSchema } from "../settings";
import type { Controller } from "./controller";

const DeviceIdSchema = z.string().min(1).max(64);

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error("Invalid arguments");
  return r.data;
}

export function registerIpc(ctrl: Controller, loc: RendererLocation): void {
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const frame = event.senderFrame;
      if (!frame || frame.parent !== null || !isTrustedRendererUrl(frame.url, loc)) {
        throw new Error("Untrusted sender");
      }
      return fn(...args);
    });
  };

  handle(IPC.getState, () => ctrl.getState());
  handle(IPC.sendCommand, (command) => {
    const cmd = parseDesktopCommand(command);
    if (!cmd) throw new Error("Invalid command");
    return ctrl.sendCommand(cmd);
  });
  handle(IPC.startPairing, () => ctrl.startPairing());
  handle(IPC.cancelPairing, () => ctrl.cancelPairing());
  handle(IPC.unpairDevice, (id) => ctrl.unpairDevice(parseOrThrow(DeviceIdSchema, id)));
  handle(IPC.updateSettings, (patch) => ctrl.updateSettings(parseOrThrow(SettingsPatchSchema, patch)));
  handle(IPC.setShortcut, (action, accelerator) =>
    ctrl.setShortcut(parseOrThrow(ShortcutActionSchema, action), parseOrThrow(AcceleratorInputSchema, accelerator)),
  );
  handle(IPC.resetShortcuts, () => ctrl.resetShortcuts());
  handle(IPC.exportData, () => ctrl.exportData());
  handle(IPC.deleteAllData, () => ctrl.deleteAllData());
  handle(IPC.getDiagnostics, () => ctrl.getDiagnostics());
  handle(IPC.panelToggle, () => ctrl.togglePanel());
  handle(IPC.panelHide, () => ctrl.hidePanel());
  handle(IPC.panelSetCollapsed, (collapsed) => ctrl.setPanelCollapsed(parseOrThrow(z.boolean(), collapsed)));
  handle(IPC.openMainWindow, (section) =>
    ctrl.openMainWindow(section === undefined ? undefined : parseOrThrow(MainSectionSchema, section)),
  );
}
