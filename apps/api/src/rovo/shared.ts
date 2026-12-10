import { createReviewUrlBuilder } from "../assessment/review-url.js";
import { AppError } from "../errors/app-error.js";
import type { CheckProjectPermissions, ProjectPermissions } from "../jira/permissions.js";
import type { ResolveSiteUrl } from "../jira/site.js";
import type { ListProjectVersions, ProjectVersion } from "../jira/versions.js";
import type { UserForgeContext } from "../routes/guards.js";

const MAX_LISTED_RELEASES = 20;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,254}$/i;

export interface RovoReleaseInput {
  projectKey?: string | undefined;
  versionId?: string | undefined;
}

export interface ReleaseSummary {
  id: string;
  name: string;
  releaseDate: string | null;
  released: boolean;
}

export interface RovoFailure {
  availableReleases?: ReleaseSummary[];
  error: { code: string; message: string };
  instructions: string;
  ok: false;
}

export interface RovoReleaseDependencies {
  checkProjectPermissions: CheckProjectPermissions;
  listProjectVersions: ListProjectVersions;
  resolveSiteUrl: ResolveSiteUrl;
}

export interface ResolvedRovoRelease {
  ok: true;
  permissions: ProjectPermissions;
  projectKey: string;
  reviewUrlForVersion: (versionId: string) => string;
  siteUrl: string;
  versionId: string;
}

const UNVERIFIED_INSTRUCTIONS =
  "Conforge could not verify this release. Tell the user it cannot be verified right now and do not fill gaps from memory or other sources.";

export function rovoFailure(
  code: string,
  message: string,
  availableReleases?: ReleaseSummary[],
): RovoFailure {
  return {
    ...(availableReleases ? { availableReleases } : {}),
    error: { code, message },
    instructions: availableReleases
      ? "Ask the user which of the available releases to review, then call this action again with its ID."
      : UNVERIFIED_INSTRUCTIONS,
    ok: false,
  };
}

function releaseSummaries(versions: ProjectVersion[]): ReleaseSummary[] {
  return versions
    .filter((version) => !version.archived)
    .sort((left, right) => Number(left.released) - Number(right.released))
    .slice(0, MAX_LISTED_RELEASES)
    .map((version) => ({
      id: version.id,
      name: version.name,
      releaseDate: version.releaseDate,
      released: version.released,
    }));
}

/** Converts any failure into a message that is safe to show through Rovo or MCP clients. */
export function safeRovoFailure(error: unknown): RovoFailure {
  if (error instanceof AppError && error.statusCode < 500) {
    return rovoFailure(error.code, error.message);
  }

  if (error instanceof AppError) {
    return rovoFailure(error.code, "A release evidence source is temporarily unavailable.");
  }

  return rovoFailure("ASSESSMENT_UNAVAILABLE", "The release information is unavailable.");
}

/**
 * Validates the project key, the caller's Browse Projects permission, and the release (a numeric
 * version ID or an exact, unambiguous version name) under the caller's own identity.
 */
export async function resolveRovoRelease(
  dependencies: RovoReleaseDependencies,
  context: UserForgeContext,
  input: RovoReleaseInput,
): Promise<ResolvedRovoRelease | RovoFailure> {
  const projectKey = input.projectKey?.trim().toUpperCase();
  const requestedVersion = input.versionId?.trim();

  if (!projectKey || !PROJECT_KEY.test(projectKey)) {
    return rovoFailure(
      "PROJECT_REQUIRED",
      "Ask the user which Jira project key the release belongs to.",
    );
  }

  const permissions = await dependencies.checkProjectPermissions({
    apiBaseUrl: context.apiBaseUrl,
    projectKey,
    userToken: context.userToken,
  });

  if (!permissions.canBrowseProject) {
    return rovoFailure(
      "JIRA_PERMISSION_DENIED",
      "The user does not have permission to browse this Jira project.",
    );
  }

  let versionId = requestedVersion && /^\d+$/.test(requestedVersion) ? requestedVersion : null;

  if (!versionId) {
    const { versions } = await dependencies.listProjectVersions({
      apiBaseUrl: context.apiBaseUrl,
      projectKey,
      userToken: context.userToken,
    });
    const named = requestedVersion
      ? versions.filter(
          (version) =>
            !version.archived && version.name.toLowerCase() === requestedVersion.toLowerCase(),
        )
      : [];

    if (named.length !== 1 || !named[0]) {
      return rovoFailure(
        "RELEASE_REQUIRED",
        requestedVersion
          ? `No single release named "${requestedVersion}" was found in ${projectKey}.`
          : `Ask the user which ${projectKey} release to review.`,
        releaseSummaries(versions),
      );
    }

    versionId = named[0].id;
  }

  const siteUrl =
    context.siteUrl ??
    (await dependencies.resolveSiteUrl({
      apiBaseUrl: context.apiBaseUrl,
      userToken: context.userToken,
    }));

  return {
    ok: true,
    permissions,
    projectKey,
    reviewUrlForVersion: createReviewUrlBuilder({
      appId: context.appId,
      environmentId: context.environmentId,
      projectKey,
      siteUrl,
    }),
    siteUrl,
    versionId,
  };
}
