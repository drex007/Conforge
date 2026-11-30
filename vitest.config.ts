import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@conforge/contracts": fileURLToPath(
        new URL("./packages/contracts/src/index.ts", import.meta.url),
      ),
      "@conforge/readiness": fileURLToPath(
        new URL("./packages/readiness/src/index.ts", import.meta.url),
      ),
    },
  },
});
