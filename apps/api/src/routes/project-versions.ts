import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions } from "../jira/permissions.js";
import type { ListProjectVersions } from "../jira/versions.js";
import { requireProjectPermission, requireUserContext } from "./guards.js";

const projectVersionParamsSchema = z
  .object({
    projectKey: z.string().trim().min(1).max(255),
  })
  .strict();

export function registerProjectVersionRoutes(
  server: FastifyInstance,
  listProjectVersions: ListProjectVersions,
  checkProjectPermissions: CheckProjectPermissions,
): void {
  server.get<{ Params: { projectKey: string } }>(
    "/api/projects/:projectKey/versions",
    async (request) => {
      const input = projectVersionParamsSchema.safeParse(request.params);

      if (!input.success) {
        throw new AppError("INVALID_JIRA_PROJECT", "The Jira project key is invalid", 400);
      }

      const context = requireUserContext(request);
      await requireProjectPermission(
        checkProjectPermissions,
        context,
        input.data.projectKey,
        "BROWSE",
      );

      return listProjectVersions({
        apiBaseUrl: context.apiBaseUrl,
        projectKey: input.data.projectKey,
        userToken: context.userToken,
      });
    },
  );
}
