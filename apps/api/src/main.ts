import { parseEnvironment } from "./config/environment.js";
import { checkDatabaseConnection, createDatabasePool } from "./database/client.js";
import { buildServer } from "./server.js";

const environment = parseEnvironment();
const pool = createDatabasePool(environment.DATABASE_URL);
const server = buildServer({
  logLevel: environment.LOG_LEVEL,
  readinessProbe: async () => {
    await checkDatabaseConnection(pool);
  },
});

server.addHook("onClose", async () => {
  await pool.end();
});

let shutdownStarted = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shutdownStarted) {
    return;
  }

  shutdownStarted = true;
  server.log.info({ signal }, "Graceful shutdown started");

  try {
    await server.close();
    server.log.info("Graceful shutdown complete");
  } catch (error) {
    server.log.error({ err: error }, "Graceful shutdown failed");
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  const address = await server.listen({
    host: environment.API_HOST,
    port: environment.API_PORT,
  });
  server.log.info({ address }, "Conforge API listening");
} catch (error) {
  server.log.fatal({ err: error }, "Conforge API failed to start");
  await server.close();
  process.exitCode = 1;
}
