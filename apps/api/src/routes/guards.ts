import type { FastifyRequest } from "fastify";

import type { AuthenticatedForgeContext } from "../auth/plugin.js";
import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions, ProjectPermissions } from "../jira/permissions.js";

export interface UserForgeContext extends AuthenticatedForgeContext {
  userToken: string;
}

export function requireUserContext(request: FastifyRequest): UserForgeContext {
  const context = request.forgeContext;

  if (!context) {
    throw new Error("Authenticated Forge context was not initialized");
  }

  if (!context.userToken) {
    throw new AppError("FORGE_USER_AUTH_REQUIRED", "Jira user authorization is required", 401);
  }

  return { ...context, userToken: context.userToken };
}

export type RequiredProjectPermission = "BROWSE" | "ADMINISTER";

/**
 * Confirms the caller's current Jira permission for the project and returns the full permission
 * set so routes can also report what the caller may do next.
 */
export async function requireProjectPermission(
  checkProjectPermissions: CheckProjectPermissions,
  context: UserForgeContext,
  projectKey: string,
  required: RequiredProjectPermission,
): Promise<ProjectPermissions> {
  const permissions = await checkProjectPermissions({
    apiBaseUrl: context.apiBaseUrl,
    projectKey,
    userToken: context.userToken,
  });

  if (!permissions.canBrowseProject) {
    throw new AppError(
      "JIRA_PERMISSION_DENIED",
      "You do not have permission to browse this Jira project",
      403,
    );
  }

  if (required === "ADMINISTER" && !permissions.canAdministerProject) {
    throw new AppError(
      "PROJECT_ADMIN_REQUIRED",
      "Only Jira project administrators can record release decisions and outcomes",
      403,
    );
  }

  return permissions;
}
