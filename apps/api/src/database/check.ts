import { checkDatabaseConnection, createDatabasePool } from "./client.js";
import { parseEnvironment } from "../config/environment.js";

const environment = parseEnvironment();
const pool = createDatabasePool(environment.DATABASE_URL);

try {
  const connection = await checkDatabaseConnection(pool);
  console.log(
    `Connected to PostgreSQL ${connection.serverVersion} database ${connection.databaseName}`,
  );
} finally {
  await pool.end();
}
