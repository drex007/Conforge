import { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { JiraFetch, ProjectVersion } from "./versions.js";

const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const REQUEST_TIMEOUT_MS = 15_000;
const RELEASE_WORK_FIELDS = ["assignee", "issuelinks", "labels", "security", "status"] as const;

const jiraIdSchema = z
  .union([z.string().trim().regex(/^\d+$/), z.number().int().nonnegative()])
  .transform(String);
const nonEmptyString = z.string().trim().min(1);

const jiraVersionSchema = z
  .object({
    archived: z.boolean().default(false),
    id: jiraIdSchema,
    name: z.string().trim().min(1).max(255),
    // GET /rest/api/3/version/{id} on Jira Cloud omits the project key and returns only projectId.
    project: nonEmptyString.optional(),
    projectId: jiraIdSchema,
    releaseDate: z.iso.date().nullable().optional(),
    released: z.boolean().default(false),
  })
  .passthrough();

const linkedIssueSchema = z
  .object({
    id: jiraIdSchema,
    key: nonEmptyString,
  })
  .passthrough();

const issueLinkSchema = z
  .object({
    id: jiraIdSchema,
    inwardIssue: linkedIssueSchema.optional(),
    outwardIssue: linkedIssueSchema.optional(),
    type: z
      .object({
        id: jiraIdSchema,
        inward: nonEmptyString,
        name: nonEmptyString,
        outward: nonEmptyString,
      })
      .passthrough(),
  })
  .passthrough()
  .superRefine((link, context) => {
    if (Number(Boolean(link.inwardIssue)) + Number(Boolean(link.outwardIssue)) !== 1) {
      context.addIssue({
        code: "custom",
        message: "An issue link must contain exactly one linked issue",
      });
    }
  });

const jiraIssueSchema = z
  .object({
    fields: z
      .object({
        assignee: z
          .object({
            accountId: nonEmptyString.optional(),
            displayName: nonEmptyString,
          })
          .passthrough()
          .nullable(),
        issuelinks: z.array(issueLinkSchema),
        labels: z.array(nonEmptyString),
        security: z.object({ id: jiraIdSchema }).passthrough().nullable(),
        status: z
          .object({
            statusCategory: z
              .object({
                key: nonEmptyString,
                name: nonEmptyString,
              })
              .passthrough(),
          })
          .passthrough(),
      })
      .passthrough(),
    id: jiraIdSchema,
    key: nonEmptyString,
  })
  .passthrough();

const jiraIssuePageSchema = z
  .object({
    isLast: z.boolean(),
    issues: z.array(jiraIssueSchema),
    nextPageToken: nonEmptyString.nullable().optional(),
  })
  .passthrough();

export interface JiraIssueLink {
  description: string;
  direction: "INWARD" | "OUTWARD";
  id: string;
  targetIssueId: string;
  targetIssueKey: string;
  typeId: string;
  typeName: string;
}

export interface JiraReleaseWorkItem {
  assignee: { accountId?: string; displayName: string } | null;
  hasIssueSecurity: boolean;
  id: string;
  key: string;
  labels: string[];
  links: JiraIssueLink[];
  statusCategoryKey: string;
  statusCategoryName: string;
}

export interface JiraReleaseWorkSnapshot {
  issues: JiraReleaseWorkItem[];
  release: ProjectVersion;
}

export interface LoadJiraReleaseWorkInput {
  apiBaseUrl: string;
  projectKey: string;
  userToken: string;
  versionId: string;
}

export type LoadJiraReleaseWork = (
  input: LoadJiraReleaseWorkInput,
) => Promise<JiraReleaseWorkSnapshot>;

export interface JiraReleaseWorkClientOptions {
  fetch?: JiraFetch;
  maxPages?: number;
  requestTimeoutMs?: number;
}

function apiUrl(apiBaseUrl: string, path: string): URL {
  const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  return new URL(`${baseUrl}${path}`);
}

function responseError(status: number, notFoundMessage: string): AppError {
  switch (status) {
    case 401:
      return new AppError("JIRA_AUTHENTICATION_FAILED", "Jira user authorization failed", 401);
    case 403:
      return new AppError(
        "JIRA_PERMISSION_DENIED",
        "You do not have permission to browse this Jira project",
        403,
      );
    case 404:
      return new AppError("RELEASE_NOT_FOUND", notFoundMessage, 404);
    case 429:
      return new AppError("JIRA_RATE_LIMITED", "Jira is temporarily rate limited", 503);
    default:
      return new AppError("JIRA_REQUEST_FAILED", "Jira could not load release work", 502);
  }
}

async function requestJira(
  fetchJira: JiraFetch,
  url: URL,
  init: RequestInit,
  requestTimeoutMs: number,
  notFoundMessage: string,
): Promise<unknown> {
  const signal = AbortSignal.timeout(requestTimeoutMs);
  let response: Response;

  try {
    response = await fetchJira(url, { ...init, signal });
  } catch {
    if (signal.aborted) {
      throw new AppError("JIRA_REQUEST_TIMEOUT", "Jira took too long to respond", 504);
    }

    throw new AppError("JIRA_UNAVAILABLE", "Jira is temporarily unavailable", 502);
  }

  if (!response.ok) {
    throw responseError(response.status, notFoundMessage);
  }

  try {
    return await response.json();
  } catch {
    throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid response", 502);
  }
}

function normalizeLink(link: z.infer<typeof issueLinkSchema>): JiraIssueLink {
  const inward = link.inwardIssue;
  const target = inward ?? link.outwardIssue;

  if (!target) {
    throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid issue link", 502);
  }

  return {
    description: inward ? link.type.inward : link.type.outward,
    direction: inward ? "INWARD" : "OUTWARD",
    id: link.id,
    targetIssueId: target.id,
    targetIssueKey: target.key,
    typeId: link.type.id,
    typeName: link.type.name,
  };
}

function normalizeIssue(issue: z.infer<typeof jiraIssueSchema>): JiraReleaseWorkItem {
  return {
    assignee: issue.fields.assignee
      ? {
          ...(issue.fields.assignee.accountId
            ? { accountId: issue.fields.assignee.accountId }
            : {}),
          displayName: issue.fields.assignee.displayName,
        }
      : null,
    hasIssueSecurity: issue.fields.security !== null,
    id: issue.id,
    key: issue.key,
    labels: issue.fields.labels,
    links: issue.fields.issuelinks.map(normalizeLink),
    statusCategoryKey: issue.fields.status.statusCategory.key,
    statusCategoryName: issue.fields.status.statusCategory.name,
  };
}

export interface LoadJiraReleaseVersionInput {
  apiBaseUrl: string;
  projectKey: string;
  userToken: string;
  versionId: string;
}

export type LoadJiraReleaseVersion = (
  input: LoadJiraReleaseVersionInput,
) => Promise<ProjectVersion>;

const jiraProjectSchema = z.object({ id: jiraIdSchema }).passthrough();

async function fetchProjectId(
  fetchJira: JiraFetch,
  input: LoadJiraReleaseVersionInput,
  requestTimeoutMs: number,
): Promise<string> {
  const projectValue = await requestJira(
    fetchJira,
    apiUrl(input.apiBaseUrl, `/rest/api/3/project/${encodeURIComponent(input.projectKey)}`),
    {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.userToken}`,
      },
      method: "GET",
    },
    requestTimeoutMs,
    "Jira project not found",
  );
  const project = jiraProjectSchema.safeParse(projectValue);

  if (!project.success) {
    throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid project", 502);
  }

  return project.data.id;
}

async function fetchReleaseVersion(
  fetchJira: JiraFetch,
  input: LoadJiraReleaseVersionInput,
  requestTimeoutMs: number,
): Promise<ProjectVersion> {
  const versionId = jiraIdSchema.safeParse(input.versionId);

  if (!versionId.success) {
    throw new AppError("INVALID_RELEASE_ID", "The Jira release ID is invalid", 400);
  }

  const versionValue = await requestJira(
    fetchJira,
    apiUrl(input.apiBaseUrl, `/rest/api/3/version/${encodeURIComponent(versionId.data)}`),
    {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.userToken}`,
      },
      method: "GET",
    },
    requestTimeoutMs,
    "Jira release not found",
  );

  const version = jiraVersionSchema.safeParse(versionValue);

  if (!version.success) {
    throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned an invalid release", 502);
  }

  const belongsToProject = version.data.project
    ? version.data.project.toUpperCase() === input.projectKey.toUpperCase()
    : version.data.projectId === (await fetchProjectId(fetchJira, input, requestTimeoutMs));

  if (!belongsToProject) {
    throw new AppError("RELEASE_NOT_FOUND", "Jira release not found in this project", 404);
  }

  return {
    archived: version.data.archived,
    id: version.data.id,
    name: version.data.name,
    projectId: version.data.projectId,
    projectKey: version.data.project ?? input.projectKey.toUpperCase(),
    releaseDate: version.data.releaseDate ?? null,
    released: version.data.released,
  };
}

/** Loads one version under the caller's identity and verifies it belongs to the project. */
export function createJiraReleaseVersionClient(
  options: Omit<JiraReleaseWorkClientOptions, "maxPages"> = {},
): LoadJiraReleaseVersion {
  const fetchJira = options.fetch ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  return async (input) => fetchReleaseVersion(fetchJira, input, requestTimeoutMs);
}

export function createJiraReleaseWorkClient(
  options: JiraReleaseWorkClientOptions = {},
): LoadJiraReleaseWork {
  const fetchJira = options.fetch ?? fetch;
  const maxPages = options.maxPages ?? MAX_PAGES;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  return async (input) => {
    const release = await fetchReleaseVersion(fetchJira, input, requestTimeoutMs);
    const issues: JiraReleaseWorkItem[] = [];
    const issueIds = new Set<string>();
    const pageTokens = new Set<string>();
    let nextPageToken: string | undefined;

    for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
      const pageValue = await requestJira(
        fetchJira,
        apiUrl(input.apiBaseUrl, "/rest/api/3/search/jql"),
        {
          body: JSON.stringify({
            fields: RELEASE_WORK_FIELDS,
            jql: `project = ${release.projectId} AND fixVersion = ${release.id} ORDER BY key ASC`,
            maxResults: PAGE_SIZE,
            ...(nextPageToken ? { nextPageToken } : {}),
          }),
          headers: {
            accept: "application/json",
            authorization: `Bearer ${input.userToken}`,
            "content-type": "application/json",
          },
          method: "POST",
        },
        requestTimeoutMs,
        "Jira release work not found",
      );

      const page = jiraIssuePageSchema.safeParse(pageValue);

      if (!page.success) {
        throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid release work", 502);
      }

      for (const jiraIssue of page.data.issues) {
        if (issueIds.has(jiraIssue.id)) {
          throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned duplicate issues", 502);
        }

        issueIds.add(jiraIssue.id);
        issues.push(normalizeIssue(jiraIssue));
      }

      if (page.data.isLast) {
        return { issues, release };
      }

      const token = page.data.nextPageToken ?? undefined;

      if (!token || pageTokens.has(token)) {
        throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid pagination", 502);
      }

      pageTokens.add(token);
      nextPageToken = token;
    }

    throw new AppError("JIRA_PAGE_LIMIT_EXCEEDED", "Jira returned too many issue pages", 502);
  };
}
