import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { ListProjectVersions } from "../jira/versions.js";

const projectVersionParamsSchema = z
  .object({
    projectKey: z.string().trim().min(1).max(255),
  })
  .strict();

export function registerProjectVersionRoutes(
  server: FastifyInstance,
  listProjectVersions: ListProjectVersions,
): void {
  server.get<{ Params: { projectKey: string } }>(
    "/api/projects/:projectKey/versions",
    async (request) => {
      const input = projectVersionParamsSchema.safeParse(request.params);

      if (!input.success) {
        throw new AppError("INVALID_JIRA_PROJECT", "The Jira project key is invalid", 400);
      }

      const context = request.forgeContext;

      if (!context) {
        throw new Error("Authenticated Forge context was not initialized");
      }

      if (!context.userToken) {
        throw new AppError("FORGE_USER_AUTH_REQUIRED", "Jira user authorization is required", 401);
      }

      return listProjectVersions({
        apiBaseUrl: context.apiBaseUrl,
        projectKey: input.data.projectKey,
        userToken: context.userToken,
      });
    },
  );
}
