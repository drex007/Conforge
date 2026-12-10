import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { createReviewUrlBuilder } from "../assessment/review-url.js";
import type { LoadReleaseAssessment } from "../assessment/service.js";
import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions } from "../jira/permissions.js";
import { requireProjectPermission, requireUserContext } from "./guards.js";

export const releaseRouteParamsSchema = z
  .object({
    projectKey: z.string().trim().min(1).max(255),
    versionId: z.string().trim().min(1).max(255),
  })
  .strict();

export function registerReleaseAssessmentRoute(
  server: FastifyInstance,
  loadReleaseAssessment: LoadReleaseAssessment,
  checkProjectPermissions: CheckProjectPermissions,
): void {
  server.get<{ Params: { projectKey: string; versionId: string } }>(
    "/api/projects/:projectKey/versions/:versionId/assessment",
    async (request) => {
      const input = releaseRouteParamsSchema.safeParse(request.params);

      if (!input.success) {
        throw new AppError(
          "INVALID_RELEASE_ASSESSMENT_REQUEST",
          "The Jira project key or release ID is invalid",
          400,
        );
      }

      const context = requireUserContext(request);

      if (!context.siteUrl) {
        throw new AppError("FORGE_SITE_CONTEXT_REQUIRED", "Jira site context is required", 400);
      }

      await requireProjectPermission(
        checkProjectPermissions,
        context,
        input.data.projectKey,
        "BROWSE",
      );

      return loadReleaseAssessment({
        apiBaseUrl: context.apiBaseUrl,
        cloudId: context.cloudId,
        installationRecordId: context.installationRecordId,
        projectKey: input.data.projectKey,
        reviewUrlForVersion: createReviewUrlBuilder({
          appId: context.appId,
          environmentId: context.environmentId,
          projectKey: input.data.projectKey,
          siteUrl: context.siteUrl,
        }),
        siteUrl: context.siteUrl,
        userToken: context.userToken,
        versionId: input.data.versionId,
      });
    },
  );
}
