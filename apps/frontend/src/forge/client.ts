import { invokeRemote, view } from "@forge/bridge";

import { parseProjectVersionsResponse, type ReleaseVersion } from "../releases.js";
import { parseForgeContext, type ConforgeForgeContext } from "./context.js";

export interface ForgeShellData {
  apiStatus: "connected";
  context: ConforgeForgeContext;
  versions: ReleaseVersion[];
}

interface SessionResponseBody {
  cloudId?: unknown;
  environmentType?: unknown;
  status?: unknown;
}

function isSessionResponseBody(value: unknown): value is SessionResponseBody {
  return typeof value === "object" && value !== null;
}

function projectVersionsError(status: number): Error {
  switch (status) {
    case 401:
      return new Error("Jira user authorization is required. Refresh the page and try again.");
    case 403:
      return new Error("You do not have permission to browse releases in this Jira project.");
    case 404:
      return new Error("This Jira project could not be found.");
    case 503:
      return new Error("Jira is temporarily busy. Please try again.");
    default:
      return new Error("Conforge could not load releases from Jira.");
  }
}

export async function loadForgeShell(): Promise<ForgeShellData> {
  await view.theme.enable();

  const context = parseForgeContext(await view.getContext());
  const [sessionResponse, versionsResponse] = await Promise.all([
    invokeRemote({ method: "GET", path: "/api/session" }),
    invokeRemote({
      method: "GET",
      path: `/api/projects/${encodeURIComponent(context.project.key)}/versions`,
    }),
  ]);

  if (
    sessionResponse.status !== 200 ||
    !isSessionResponseBody(sessionResponse.body) ||
    sessionResponse.body.status !== "authenticated"
  ) {
    throw new Error("The Conforge API session could not be established");
  }

  if (sessionResponse.body.cloudId !== context.cloudId) {
    throw new Error("The Forge frontend and API tenant contexts do not match");
  }

  if (versionsResponse.status !== 200) {
    throw projectVersionsError(versionsResponse.status);
  }

  const { versions } = parseProjectVersionsResponse(versionsResponse.body);

  if (
    versions.some(
      (version) =>
        version.projectId !== context.project.id || version.projectKey !== context.project.key,
    )
  ) {
    throw new Error("The Jira project and release contexts do not match");
  }

  return {
    apiStatus: "connected",
    context,
    versions,
  };
}
