import type { JiraFetch } from "./versions.js";

/** The custom field type behind Jira's "Development" field on work items. */
export const DEVELOPMENT_SUMMARY_FIELD_TYPE =
  "com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf";

const FIELD_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_ISSUES = 100;
const REQUEST_TIMEOUT_MS = 15_000;

export type DevelopmentPullRequestState = "DECLINED" | "MERGED" | "OPEN";

/**
 * What Jira's development summary says about one work item. Jira keeps this summary for its
 * Development panel; it has counts and an overall state, but no titles, reviewers, or links.
 */
export interface DevelopmentSummary {
  /** Linked deployments, or null when the summary does not say. */
  deployments: {
    count: number;
    /** Deployments Jira counts as successful, or null when the summary does not say. */
    successfulCount: number | null;
  } | null;
  /** Linked pull requests, or null when the summary does not say. */
  pullRequests: {
    count: number;
    /** The overall state Jira shows, or null when it is not one Conforge understands. */
    state: DevelopmentPullRequestState | null;
    /** Pull requests in that overall state. */
    stateCount: number;
  } | null;
}

export interface LoadDevelopmentSummariesInput {
  apiBaseUrl: string;
  issueIds: string[];
  userToken: string;
}

/** Summaries by issue ID. An issue is missing when its summary could not be read. */
export type LoadDevelopmentSummaries = (
  input: LoadDevelopmentSummariesInput,
) => Promise<Map<string, DevelopmentSummary>>;

export interface JiraDevelopmentSummaryClientOptions {
  fetch?: JiraFetch;
  now?: () => number;
  /** Called with the raw summary when it lists deployments or cannot be parsed. */
  onRawSummary?: (issueId: string, raw: string) => void;
  requestTimeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function pullRequestState(value: unknown): DevelopmentPullRequestState | null {
  return value === "OPEN" || value === "MERGED" || value === "DECLINED" ? value : null;
}

/** Reads the JSON part of the summary, which Jira embeds after `json=` in a string value. */
function summaryJson(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const start = value.indexOf("json=");

  if (start < 0) {
    return null;
  }

  let text = value.slice(start + "json=".length).trim();

  // The JSON is followed by the closing brace of the outer `{…, json={…}}` wrapper.
  for (let attempt = 0; attempt < 3 && text.length > 0; attempt += 1) {
    try {
      const parsed: unknown = JSON.parse(text);
      return isRecord(parsed) ? parsed : null;
    } catch {
      text = text.slice(0, -1).trimEnd();
    }
  }

  return null;
}

/** Reads the `pullrequest={dataType=pullrequest, state=OPEN, stateCount=1}` prefix form. */
function pullRequestsFromPrefix(value: string): DevelopmentSummary["pullRequests"] {
  const match = /pullrequest=\{[^}]*state=([A-Z_]+)[^}]*stateCount=(\d+)/.exec(value);

  if (!match?.[1] || !match[2]) {
    return null;
  }

  const stateCount = Number(match[2]);
  return { count: stateCount, state: pullRequestState(match[1]), stateCount };
}

/**
 * Parses Jira's development summary field. An empty value means the work item has no development
 * activity. Returns null when the value is present but not in a shape Conforge can read.
 */
export function parseDevelopmentSummary(value: unknown): DevelopmentSummary | null {
  if (value === null || value === undefined || value === "" || value === "{}") {
    return {
      deployments: { count: 0, successfulCount: 0 },
      pullRequests: { count: 0, state: null, stateCount: 0 },
    };
  }

  const json = summaryJson(value);
  const cached = json && isRecord(json.cachedValue) ? json.cachedValue : json;
  const summary = cached && isRecord(cached.summary) ? cached.summary : null;

  if (!summary) {
    const pullRequests = typeof value === "string" ? pullRequestsFromPrefix(value) : null;
    return pullRequests ? { deployments: null, pullRequests } : null;
  }

  const pullRequestOverall =
    isRecord(summary.pullrequest) && isRecord(summary.pullrequest.overall)
      ? summary.pullrequest.overall
      : null;
  const deploymentOverall =
    isRecord(summary["deployment-environment"]) &&
    isRecord(summary["deployment-environment"].overall)
      ? summary["deployment-environment"].overall
      : null;

  let pullRequests: DevelopmentSummary["pullRequests"] = null;

  if (!isRecord(summary.pullrequest)) {
    pullRequests = { count: 0, state: null, stateCount: 0 };
  } else if (pullRequestOverall) {
    const total = count(pullRequestOverall.count);

    if (total !== null) {
      pullRequests = {
        count: total,
        state: pullRequestState(pullRequestOverall.state),
        stateCount: count(pullRequestOverall.stateCount) ?? total,
      };
    }
  }

  let deployments: DevelopmentSummary["deployments"] = null;

  if (!isRecord(summary["deployment-environment"])) {
    deployments = { count: 0, successfulCount: 0 };
  } else if (deploymentOverall) {
    const total = count(deploymentOverall.count);

    if (total !== null) {
      deployments = { count: total, successfulCount: count(deploymentOverall.successfulCount) };
    }
  }

  return { deployments, pullRequests };
}

function apiUrl(apiBaseUrl: string, path: string): URL {
  const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  return new URL(`${baseUrl}${path}`);
}

function rawText(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 2_000 ? `${text.slice(0, 2_000)}…` : text;
}

/**
 * Reads Jira's development summary for release issues under the caller's identity. This is the
 * fallback when Teamwork Graph links an item but cannot return it. Any failure returns no
 * summaries, so the affected evidence stays unverified.
 */
export function createJiraDevelopmentSummaryClient(
  options: JiraDevelopmentSummaryClientOptions = {},
): LoadDevelopmentSummaries {
  const fetchJira = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const fieldIds = new Map<string, { expiresAt: number; id: string | null }>();

  async function requestJson(url: URL, init: RequestInit, userToken: string): Promise<unknown> {
    const response = await fetchJira(url, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${userToken}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Jira returned HTTP ${response.status}`);
    }

    return response.json();
  }

  async function developmentFieldId(apiBaseUrl: string, userToken: string) {
    const cached = fieldIds.get(apiBaseUrl);

    if (cached && cached.expiresAt > now()) {
      return cached.id;
    }

    const fields = await requestJson(
      apiUrl(apiBaseUrl, "/rest/api/3/field"),
      { method: "GET" },
      userToken,
    );
    const field = Array.isArray(fields)
      ? fields.find(
          (candidate) =>
            isRecord(candidate) &&
            isRecord(candidate.schema) &&
            candidate.schema.custom === DEVELOPMENT_SUMMARY_FIELD_TYPE,
        )
      : undefined;
    const id = isRecord(field) && typeof field.id === "string" ? field.id : null;

    fieldIds.set(apiBaseUrl, { expiresAt: now() + FIELD_CACHE_TTL_MS, id });
    return id;
  }

  return async (input) => {
    const summaries = new Map<string, DevelopmentSummary>();
    const issueIds = [...new Set(input.issueIds)]
      .filter((id) => /^\d+$/.test(id))
      .slice(0, MAX_ISSUES);

    if (issueIds.length === 0) {
      return summaries;
    }

    try {
      const fieldId = await developmentFieldId(input.apiBaseUrl, input.userToken);

      if (!fieldId) {
        return summaries;
      }

      const page = await requestJson(
        apiUrl(input.apiBaseUrl, "/rest/api/3/search/jql"),
        {
          body: JSON.stringify({
            fields: [fieldId],
            jql: `id in (${issueIds.join(",")})`,
            maxResults: MAX_ISSUES,
          }),
          method: "POST",
        },
        input.userToken,
      );
      const issues = isRecord(page) && Array.isArray(page.issues) ? page.issues : [];

      for (const issue of issues) {
        if (!isRecord(issue) || typeof issue.id !== "string" || !isRecord(issue.fields)) {
          continue;
        }

        const raw = issue.fields[fieldId];
        const summary = parseDevelopmentSummary(raw);

        if (!summary || summary.deployments?.count !== 0) {
          options.onRawSummary?.(issue.id, rawText(raw));
        }

        if (summary) {
          summaries.set(issue.id, summary);
        }
      }
    } catch {
      return new Map();
    }

    return summaries;
  };
}
