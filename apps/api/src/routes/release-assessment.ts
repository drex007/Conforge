import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { LoadReleaseAssessment } from "../assessment/service.js";
import { AppError } from "../errors/app-error.js";

const releaseAssessmentParamsSchema = z
  .object({
    projectKey: z.string().trim().min(1).max(255),
    versionId: z.string().trim().min(1).max(255),
  })
  .strict();

export function registerReleaseAssessmentRoute(
  server: FastifyInstance,
  loadReleaseAssessment: LoadReleaseAssessment,
): void {
  server.get<{ Params: { projectKey: string; versionId: string } }>(
    "/api/projects/:projectKey/versions/:versionId/assessment",
    async (request) => {
      const input = releaseAssessmentParamsSchema.safeParse(request.params);

      if (!input.success) {
        throw new AppError(
          "INVALID_RELEASE_ASSESSMENT_REQUEST",
          "The Jira project key or release ID is invalid",
          400,
        );
      }

      const context = request.forgeContext;

      if (!context) {
        throw new Error("Authenticated Forge context was not initialized");
      }

      if (!context.userToken) {
        throw new AppError("FORGE_USER_AUTH_REQUIRED", "Jira user authorization is required", 401);
      }

      if (!context.siteUrl) {
        throw new AppError("FORGE_SITE_CONTEXT_REQUIRED", "Jira site context is required", 400);
      }

      return loadReleaseAssessment({
        apiBaseUrl: context.apiBaseUrl,
        cloudId: context.cloudId,
        projectKey: input.data.projectKey,
        siteUrl: context.siteUrl,
        userToken: context.userToken,
        versionId: input.data.versionId,
      });
    },
  );
}
