import type { FastifyInstance, FastifyRequest } from "fastify";

import type { LoadReleaseAssessment } from "../assessment/service.js";
import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions } from "../jira/permissions.js";
import type { ListProjectVersions } from "../jira/versions.js";
import { registerProjectVersionRoutes } from "../routes/project-versions.js";
import { registerReleaseAssessmentRoute } from "../routes/release-assessment.js";
import { registerSessionRoute } from "../routes/session.js";
import type { ForgeInvocationContext, VerifyForgeInvocation } from "./forge-fit.js";

export interface AuthenticatedForgeContext extends ForgeInvocationContext {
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

export type RegisterInstallation = (installation: InstallationRegistration) => Promise<void>;

export interface ForgeAuthPluginOptions {
  checkProjectPermissions: CheckProjectPermissions;
  listProjectVersions: ListProjectVersions;
  loadReleaseAssessment: LoadReleaseAssessment;
  registerInstallation: RegisterInstallation;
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

    request.forgeContext = {
      ...verified,
      ...(userToken ? { userToken } : {}),
    };

    await options.registerInstallation({
      cloudId: verified.cloudId,
      forgeInstallationId: verified.installationId,
    });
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
  registerSessionRoute(server);
}
