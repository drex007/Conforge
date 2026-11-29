import type { FastifyInstance } from "fastify";

export type ReadinessProbe = () => Promise<void>;

export function registerHealthRoutes(
  server: FastifyInstance,
  readinessProbe: ReadinessProbe,
): void {
  server.get("/health", { logLevel: "silent" }, async () => {
    return {
      service: "conforge-api",
      status: "ok",
    };
  });

  server.get("/ready", { logLevel: "silent" }, async (_request, reply) => {
    try {
      await readinessProbe();
      return {
        checks: { database: "up" },
        status: "ready",
      };
    } catch {
      return reply.status(503).send({
        checks: { database: "down" },
        status: "not_ready",
      });
    }
  });
}
