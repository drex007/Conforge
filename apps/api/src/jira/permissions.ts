import { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { JiraFetch } from "./versions.js";

const REQUEST_TIMEOUT_MS = 10_000;

const permissionEntrySchema = z.object({ havePermission: z.boolean() }).passthrough();
const myPermissionsSchema = z
  .object({
    permissions: z
      .object({
        ADMINISTER_PROJECTS: permissionEntrySchema.optional(),
        BROWSE_PROJECTS: permissionEntrySchema.optional(),
      })
      .passthrough(),
  })
  .passthrough();

export interface ProjectPermissions {
  canAdministerProject: boolean;
  canBrowseProject: boolean;
}

export interface CheckProjectPermissionsInput {
  apiBaseUrl: string;
  projectKey: string;
  userToken: string;
}

export type CheckProjectPermissions = (
  input: CheckProjectPermissionsInput,
) => Promise<ProjectPermissions>;

export interface JiraPermissionClientOptions {
  fetch?: JiraFetch;
  requestTimeoutMs?: number;
}

function permissionsUrl(apiBaseUrl: string, projectKey: string): URL {
  const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  const url = new URL(`${baseUrl}/rest/api/3/mypermissions`);

  url.searchParams.set("projectKey", projectKey);
  url.searchParams.set("permissions", "BROWSE_PROJECTS,ADMINISTER_PROJECTS");

  return url;
}

function responseError(status: number): AppError {
  switch (status) {
    case 400:
    case 404:
      return new AppError("JIRA_PROJECT_NOT_FOUND", "Jira project not found", 404);
    case 401:
      return new AppError("JIRA_AUTHENTICATION_FAILED", "Jira user authorization failed", 401);
    case 429:
      return new AppError("JIRA_RATE_LIMITED", "Jira is temporarily rate limited", 503);
    default:
      return new AppError(
        "JIRA_REQUEST_FAILED",
        "Jira could not confirm your project permissions",
        502,
      );
  }
}

/**
 * Reads the caller's current Jira project permissions with their own user token. Every API
 * route checks these on the server, so direct invocations cannot bypass the dashboard.
 */
export function createJiraPermissionClient(
  options: JiraPermissionClientOptions = {},
): CheckProjectPermissions {
  const fetchJira = options.fetch ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  return async (input) => {
    const signal = AbortSignal.timeout(requestTimeoutMs);
    let response: Response;

    try {
      response = await fetchJira(permissionsUrl(input.apiBaseUrl, input.projectKey), {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${input.userToken}`,
        },
        method: "GET",
        signal,
      });
    } catch {
      if (signal.aborted) {
        throw new AppError("JIRA_REQUEST_TIMEOUT", "Jira took too long to respond", 504);
      }

      throw new AppError("JIRA_UNAVAILABLE", "Jira is temporarily unavailable", 502);
    }

    if (!response.ok) {
      throw responseError(response.status);
    }

    let body: unknown;

    try {
      body = await response.json();
    } catch {
      throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid response", 502);
    }

    const parsed = myPermissionsSchema.safeParse(body);

    if (!parsed.success) {
      throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid permissions", 502);
    }

    const browse = parsed.data.permissions.BROWSE_PROJECTS?.havePermission === true;

    return {
      // Administering a project is meaningless without being able to see it.
      canAdministerProject:
        browse && parsed.data.permissions.ADMINISTER_PROJECTS?.havePermission === true,
      canBrowseProject: browse,
    };
  };
}
