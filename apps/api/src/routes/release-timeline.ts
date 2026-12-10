import { recordDecisionRequestSchema, recordOutcomeRequestSchema } from "@conforge/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions } from "../jira/permissions.js";
import {
  assertTarget,
  type ReleaseCallerContext,
  type ReleaseTarget,
  type ReleaseTimelineService,
} from "../release-events/service.js";
import {
  requireProjectPermission,
  requireUserContext,
  type RequiredProjectPermission,
} from "./guards.js";
import { releaseRouteParamsSchema } from "./release-assessment.js";

type ReleaseParams = { Params: { projectKey: string; versionId: string } };

function parseTarget(request: FastifyRequest): ReleaseTarget {
  const input = releaseRouteParamsSchema.safeParse(request.params);

  if (!input.success) {
    throw new AppError(
      "INVALID_RELEASE_REQUEST",
      "The Jira project key or release ID is invalid",
      400,
    );
  }

  return input.data;
}

function parseBody<TSchema extends z.ZodType>(schema: TSchema, body: unknown): z.infer<TSchema> {
  const result = schema.safeParse(body);

  if (!result.success) {
    const fieldErrors: Record<string, string[]> = {};

    for (const issue of result.error.issues) {
      const field = issue.path.join(".") || "body";
      fieldErrors[field] = [...(fieldErrors[field] ?? []), issue.message];
    }

    throw new AppError("VALIDATION_ERROR", "The release record is invalid", 400, {
      fields: Object.keys(fieldErrors).sort().join(","),
    });
  }

  return result.data;
}

async function callerFor(
  request: FastifyRequest,
  checkProjectPermissions: CheckProjectPermissions,
  projectKey: string,
  required: RequiredProjectPermission,
): Promise<ReleaseCallerContext> {
  const context = requireUserContext(request);
  const permissions = await requireProjectPermission(
    checkProjectPermissions,
    context,
    projectKey,
    required,
  );

  return {
    accountId: context.accountId,
    apiBaseUrl: context.apiBaseUrl,
    canAdministerProject: permissions.canAdministerProject,
    cloudId: context.cloudId,
    installationRecordId: context.installationRecordId,
    siteUrl: context.siteUrl,
    userToken: context.userToken,
  };
}

export function registerReleaseTimelineRoutes(
  server: FastifyInstance,
  service: ReleaseTimelineService,
  checkProjectPermissions: CheckProjectPermissions,
): void {
  const base = "/api/projects/:projectKey/versions/:versionId";

  server.get<ReleaseParams>(`${base}/timeline`, async (request) => {
    const target = parseTarget(request);
    const caller = await callerFor(request, checkProjectPermissions, target.projectKey, "BROWSE");

    return service.getTimeline(caller, target);
  });

  server.get<ReleaseParams>(`${base}/outcome-preview`, async (request) => {
    const target = parseTarget(request);
    const caller = await callerFor(
      request,
      checkProjectPermissions,
      target.projectKey,
      "ADMINISTER",
    );

    return service.previewOutcome(caller, target);
  });

  server.post<ReleaseParams>(`${base}/decisions`, async (request, reply) => {
    const target = parseTarget(request);
    const body = parseBody(recordDecisionRequestSchema, request.body);
    assertTarget(body, target);
    const caller = await callerFor(
      request,
      checkProjectPermissions,
      target.projectKey,
      "ADMINISTER",
    );
    const response = await service.recordDecision(caller, body);

    return reply.status(201).send(response);
  });

  server.post<ReleaseParams>(`${base}/outcomes`, async (request, reply) => {
    const target = parseTarget(request);
    const body = parseBody(recordOutcomeRequestSchema, request.body);
    assertTarget(body, target);
    const caller = await callerFor(
      request,
      checkProjectPermissions,
      target.projectKey,
      "ADMINISTER",
    );
    const response = await service.recordOutcome(caller, body);

    return reply.status(201).send(response);
  });
}
