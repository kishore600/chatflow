import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = resolve(import.meta.dirname, "src/renderer");

// Renderer bundles are loaded from file:// by Electron, hence base "./".
export default defineConfig({
  root,
  base: "./",
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, "dist/renderer"),
    emptyOutDir: true,
    target: "chrome140",
    rollupOptions: {
      input: {
        index: resolve(root, "index.html"),
        panel: resolve(root, "panel.html"),
      },
    },
  },
});
