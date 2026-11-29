import type { FastifyServerOptions } from "fastify";

import type { Environment } from "../config/environment.js";

type LoggerOptions = Exclude<FastifyServerOptions["logger"], boolean | undefined>;

const sensitiveLogPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-forge-invocation-token']",
  "req.headers['x-forge-oauth-system']",
  "req.headers['x-forge-oauth-user']",
];

export function createLoggerOptions(level: Environment["LOG_LEVEL"]): LoggerOptions {
  return {
    level,
    redact: {
      censor: "[Redacted]",
      paths: sensitiveLogPaths,
    },
  };
}
