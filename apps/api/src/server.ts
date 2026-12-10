import fastify, { type FastifyServerOptions } from "fastify";

import type { LoadReleaseAssessment } from "./assessment/service.js";
import { registerForgeProtectedRoutes, type RegisterInstallation } from "./auth/plugin.js";
import type { VerifyForgeInvocation } from "./auth/forge-fit.js";
import type { Environment } from "./config/environment.js";
import { registerErrorHandling } from "./errors/handler.js";
import { createLoggerOptions } from "./logging/options.js";
import type { ReleaseTimelineService } from "./release-events/service.js";
import type { RunRovoAssessmentAction } from "./rovo/release-assessment-action.js";
import { registerHealthRoutes, type ReadinessProbe } from "./routes/health.js";
import type { CheckProjectPermissions } from "./jira/permissions.js";
import type { ListProjectVersions } from "./jira/versions.js";

export interface BuildServerOptions {
  checkProjectPermissions: CheckProjectPermissions;
  forgeAuthentication: {
    registerInstallation: RegisterInstallation;
    verifyForgeInvocation: VerifyForgeInvocation;
  };
  listProjectVersions: ListProjectVersions;
  loadReleaseAssessment: LoadReleaseAssessment;
  logger?: FastifyServerOptions["logger"];
  logLevel?: Environment["LOG_LEVEL"];
  readinessProbe: ReadinessProbe;
  releaseTimeline: ReleaseTimelineService;
  rovoAssessmentAction: RunRovoAssessmentAction;
}

export function buildServer(options: BuildServerOptions) {
  const server = fastify({
    bodyLimit: 1_048_576,
    forceCloseConnections: "idle",
    logger: options.logger ?? createLoggerOptions(options.logLevel ?? "info"),
    return503OnClosing: true,
  });

  registerErrorHandling(server);
  registerHealthRoutes(server, options.readinessProbe);
  server.register(registerForgeProtectedRoutes, {
    ...options.forgeAuthentication,
    checkProjectPermissions: options.checkProjectPermissions,
    listProjectVersions: options.listProjectVersions,
    loadReleaseAssessment: options.loadReleaseAssessment,
    releaseTimeline: options.releaseTimeline,
    rovoAssessmentAction: options.rovoAssessmentAction,
  });

  return server;
}
