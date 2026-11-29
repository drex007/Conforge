import { Pool, type PoolConfig } from "pg";

export interface DatabaseConnectionInfo {
  databaseName: string;
  serverVersion: string;
}

export function createDatabasePool(databaseUrl: string, overrides: PoolConfig = {}): Pool {
  return new Pool({
    application_name: "conforge-api",
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    max: 10,
    ...overrides,
  });
}

export async function checkDatabaseConnection(pool: Pool): Promise<DatabaseConnectionInfo> {
  const result = await pool.query<{
    database_name: string;
    server_version: string;
  }>(`
    SELECT
      current_database() AS database_name,
      current_setting('server_version') AS server_version
  `);

  const connectionInfo = result.rows[0];

  if (!connectionInfo) {
    throw new Error("PostgreSQL connection check returned no rows");
  }

  return {
    databaseName: connectionInfo.database_name,
    serverVersion: connectionInfo.server_version,
  };
}
