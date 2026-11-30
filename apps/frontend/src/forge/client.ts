import { invokeRemote, view } from "@forge/bridge";

import { parseReleaseAssessment, type ReleaseAssessment } from "../assessments.js";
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

function releaseAssessmentError(status: number): Error {
  switch (status) {
    case 401:
      return new Error("Jira user authorization is required. Refresh the page and try again.");
    case 403:
      return new Error("You do not have permission to review this Jira release.");
    case 404:
      return new Error("This Jira release could not be found in the selected project.");
    case 503:
    case 504:
      return new Error("Release evidence is temporarily unavailable. Please try again.");
    default:
      return new Error("Conforge could not assess this Jira release.");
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

export async function loadReleaseAssessment(
  projectKey: string,
  versionId: string,
): Promise<ReleaseAssessment> {
  const response = await invokeRemote({
    method: "GET",
    path: `/api/projects/${encodeURIComponent(projectKey)}/versions/${encodeURIComponent(versionId)}/assessment`,
  });

  if (response.status !== 200) {
    throw releaseAssessmentError(response.status);
  }

  const assessment = parseReleaseAssessment(response.body);

  if (assessment.release.projectKey !== projectKey || assessment.release.id !== versionId) {
    throw new Error("The selected release and assessment contexts do not match");
  }

  return assessment;
}
