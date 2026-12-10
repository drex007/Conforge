import type { FastifyInstance, FastifyRequest } from "fastify";

import type { LoadReleaseAssessment } from "../assessment/service.js";
import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions } from "../jira/permissions.js";
import type { ListProjectVersions } from "../jira/versions.js";
import type { ReleaseTimelineService } from "../release-events/service.js";
import type { RunRovoAssessmentAction } from "../rovo/release-assessment-action.js";
import { registerProjectVersionRoutes } from "../routes/project-versions.js";
import { registerReleaseAssessmentRoute } from "../routes/release-assessment.js";
import { registerReleaseTimelineRoutes } from "../routes/release-timeline.js";
import { registerRovoRoutes } from "../routes/rovo.js";
import { registerSessionRoute } from "../routes/session.js";
import type { ForgeInvocationContext, VerifyForgeInvocation } from "./forge-fit.js";

export interface AuthenticatedForgeContext extends ForgeInvocationContext {
  /** Internal UUID of the verified installation; the tenant key for stored records. */
  installationRecordId: string;
  userToken?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    forgeContext?: AuthenticatedForgeContext;
  }
}

export interface InstallationRegistration {
  cloudId: string;
  forgeInstallationId: string;
}

export interface RegisteredInstallation {
  id: string;
}

export type RegisterInstallation = (
  installation: InstallationRegistration,
) => Promise<RegisteredInstallation>;

export interface ForgeAuthPluginOptions {
  checkProjectPermissions: CheckProjectPermissions;
  listProjectVersions: ListProjectVersions;
  loadReleaseAssessment: LoadReleaseAssessment;
  registerInstallation: RegisterInstallation;
  releaseTimeline: ReleaseTimelineService;
  rovoAssessmentAction: RunRovoAssessmentAction;
  verifyForgeInvocation: VerifyForgeInvocation;
}

function bearerToken(request: FastifyRequest): string {
  const authorization = request.headers.authorization;
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);

  if (!match?.[1]) {
    throw new AppError("FORGE_AUTH_REQUIRED", "Forge authentication is required", 401);
  }

  return match[1];
}

function optionalHeader(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export async function registerForgeProtectedRoutes(
  server: FastifyInstance,
  options: ForgeAuthPluginOptions,
): Promise<void> {
  server.decorateRequest("forgeContext");

  server.addHook("onRequest", async (request) => {
    let verified: ForgeInvocationContext;

    try {
      verified = await options.verifyForgeInvocation(bearerToken(request));
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw new AppError("INVALID_FORGE_INVOCATION", "Forge authentication failed", 401);
    }

    const userToken = optionalHeader(request, "x-forge-oauth-user");
    const installation = await options.registerInstallation({
      cloudId: verified.cloudId,
      forgeInstallationId: verified.installationId,
    });

    request.forgeContext = {
      ...verified,
      installationRecordId: installation.id,
      ...(userToken ? { userToken } : {}),
    };
  });

  registerProjectVersionRoutes(
    server,
    options.listProjectVersions,
    options.checkProjectPermissions,
  );
  registerReleaseAssessmentRoute(
    server,
    options.loadReleaseAssessment,
    options.checkProjectPermissions,
  );
  registerReleaseTimelineRoutes(server, options.releaseTimeline, options.checkProjectPermissions);
  registerRovoRoutes(server, options.rovoAssessmentAction);
  registerSessionRoute(server);
}
