import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { parseEnvironment } from "../config/environment.js";
import { createDatabasePool } from "./client.js";
import { createDatabase } from "./orm.js";

const environment = parseEnvironment();
const pool = createDatabasePool(environment.DATABASE_URL, { max: 1 });
const database = createDatabase(pool);
const migrationsFolder = fileURLToPath(new URL("../../../../migrations", import.meta.url));

try {
  await migrate(database, { migrationsFolder });
  console.log("PostgreSQL migrations applied successfully");
} finally {
  await pool.end();
}
