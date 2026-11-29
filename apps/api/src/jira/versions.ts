import { z } from "zod";

import { AppError } from "../errors/app-error.js";

const PAGE_SIZE = 100;
const MAX_PAGES = 100;

const jiraIdentifierSchema = z
  .union([z.string().trim().min(1), z.number().int().nonnegative()])
  .transform(String);

const jiraVersionSchema = z
  .object({
    archived: z.boolean().default(false),
    id: jiraIdentifierSchema,
    name: z.string().trim().min(1).max(255),
    projectId: jiraIdentifierSchema,
    releaseDate: z.iso.date().nullable().optional(),
    released: z.boolean().default(false),
  })
  .passthrough();

const jiraVersionPageSchema = z
  .object({
    isLast: z.boolean(),
    startAt: z.number().int().nonnegative(),
    values: z.array(jiraVersionSchema),
  })
  .passthrough();

export interface ListProjectVersionsInput {
  apiBaseUrl: string;
  projectKey: string;
  userToken: string;
}

export interface ProjectVersion {
  archived: boolean;
  id: string;
  name: string;
  projectId: string;
  projectKey: string;
  releaseDate: string | null;
  released: boolean;
}

export interface ListProjectVersionsResult {
  versions: ProjectVersion[];
}

export type ListProjectVersions = (
  input: ListProjectVersionsInput,
) => Promise<ListProjectVersionsResult>;

export type JiraFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface JiraVersionClientOptions {
  fetch?: JiraFetch;
  maxPages?: number;
}

function requestUrl(apiBaseUrl: string, projectKey: string, startAt: number): URL {
  const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  const url = new URL(`${baseUrl}/rest/api/3/project/${encodeURIComponent(projectKey)}/version`);

  url.searchParams.set("startAt", String(startAt));
  url.searchParams.set("maxResults", String(PAGE_SIZE));

  return url;
}

function jiraResponseError(status: number): AppError {
  switch (status) {
    case 400:
      return new AppError("INVALID_JIRA_PROJECT", "The Jira project key is invalid", 400);
    case 401:
      return new AppError("JIRA_AUTHENTICATION_FAILED", "Jira user authorization failed", 401);
    case 403:
      return new AppError(
        "JIRA_PERMISSION_DENIED",
        "You do not have permission to browse this Jira project",
        403,
      );
    case 404:
      return new AppError("JIRA_PROJECT_NOT_FOUND", "Jira project not found", 404);
    case 429:
      return new AppError("JIRA_RATE_LIMITED", "Jira is temporarily rate limited", 503);
    default:
      return new AppError("JIRA_REQUEST_FAILED", "Jira could not load project versions", 502);
  }
}

async function loadPage(fetchJira: JiraFetch, input: ListProjectVersionsInput, startAt: number) {
  let response: Response;

  try {
    response = await fetchJira(requestUrl(input.apiBaseUrl, input.projectKey, startAt), {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.userToken}`,
      },
      method: "GET",
    });
  } catch {
    throw new AppError("JIRA_UNAVAILABLE", "Jira is temporarily unavailable", 502);
  }

  if (!response.ok) {
    throw jiraResponseError(response.status);
  }

  try {
    return jiraVersionPageSchema.parse(await response.json());
  } catch {
    throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid response", 502);
  }
}

export function createJiraVersionClient(
  options: JiraVersionClientOptions = {},
): ListProjectVersions {
  const fetchJira = options.fetch ?? fetch;
  const maxPages = options.maxPages ?? MAX_PAGES;

  return async (input) => {
    const versions: ProjectVersion[] = [];
    const visitedOffsets = new Set<number>();
    let startAt = 0;

    for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
      if (visitedOffsets.has(startAt)) {
        throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid pagination", 502);
      }

      visitedOffsets.add(startAt);
      const page = await loadPage(fetchJira, input, startAt);

      if (page.startAt !== startAt) {
        throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid pagination", 502);
      }

      versions.push(
        ...page.values.map((version) => ({
          archived: version.archived,
          id: version.id,
          name: version.name,
          projectId: version.projectId,
          projectKey: input.projectKey,
          releaseDate: version.releaseDate ?? null,
          released: version.released,
        })),
      );

      if (page.isLast) {
        return { versions };
      }

      const nextStartAt = page.startAt + page.values.length;

      if (nextStartAt <= startAt) {
        throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid pagination", 502);
      }

      startAt = nextStartAt;
    }

    throw new AppError("JIRA_PAGE_LIMIT_EXCEEDED", "Jira returned too many version pages", 502);
  };
}
