import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  out: "../../migrations",
  schema: "./src/database/schema/index.ts",
  strict: true,
  verbose: true,
});
