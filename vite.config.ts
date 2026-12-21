// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

// The Tauri shell loads the interface from this fixed address during development.
export default defineConfig({
  plugins: [react()],
  // The product name and version are defined once, in src-tauri/tauri.conf.json.
  // They are handed to the interface here when it is built, so the interface
  // never repeats them and needs no permission to ask the backend for them.
  define: {
    __PRODUCT_NAME__: JSON.stringify(tauriConfig.productName),
    __PRODUCT_VERSION__: JSON.stringify(tauriConfig.version),
  },
  clearScreen: false,
  test: {
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
