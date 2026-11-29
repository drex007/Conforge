import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";

import * as schema from "./schema/index.js";

export type ConforgeDatabase = NodePgDatabase<typeof schema>;

export function createDatabase(pool: Pool): ConforgeDatabase {
  return drizzle({ client: pool, schema });
}
