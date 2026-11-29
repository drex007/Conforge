import type { FastifyInstance } from "fastify";

export function registerSessionRoute(server: FastifyInstance): void {
  server.get("/api/session", async (request) => {
    const context = request.forgeContext;

    if (!context) {
      throw new Error("Authenticated Forge context was not initialized");
    }

    return {
      cloudId: context.cloudId,
      environmentType: context.environmentType,
      status: "authenticated",
    };
  });
}
