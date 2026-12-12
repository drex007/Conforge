import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Forge serves Custom UI from a sub-path, so asset URLs must be relative.
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@conforge/contracts": fileURLToPath(
        new URL("../../packages/contracts/src/index.ts", import.meta.url),
      ),
    },
  },
});
