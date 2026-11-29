import fastify, { type FastifyServerOptions } from "fastify";

import type { Environment } from "./config/environment.js";
import { registerErrorHandling } from "./errors/handler.js";
import { createLoggerOptions } from "./logging/options.js";
import { registerHealthRoutes, type ReadinessProbe } from "./routes/health.js";

export interface BuildServerOptions {
  logger?: FastifyServerOptions["logger"];
  logLevel?: Environment["LOG_LEVEL"];
  readinessProbe: ReadinessProbe;
}

export function buildServer(options: BuildServerOptions) {
  const server = fastify({
    bodyLimit: 1_048_576,
    forceCloseConnections: "idle",
    logger: options.logger ?? createLoggerOptions(options.logLevel ?? "info"),
    return503OnClosing: true,
  });

  registerErrorHandling(server);
  registerHealthRoutes(server, options.readinessProbe);

  return server;
}
