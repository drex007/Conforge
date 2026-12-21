import { z } from "zod";

import type { JiraReleaseWorkSnapshot } from "../jira/release-work.js";
import {
  httpsEndpoint,
  issueAri,
  mapWithConcurrency,
  describeGraphDetail,
  positiveInteger,
  type ReportTeamworkGraphIncomplete,
  TEAMWORK_GRAPH_URL,
  type TeamworkGraphFetch,
} from "./shared.js";

export type { TeamworkGraphFetch } from "./shared.js";

const PAGE_SIZE = 25;
const DEFAULT_CONCURRENCY = 3;
const DEFAULT_MAX_ISSUES = 100;
const DEFAULT_MAX_PAGES_PER_ISSUE = 20;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export const LINKED_PULL_REQUESTS_QUERY = `query conforge_linkedPullRequests($id: ID!, $first: Int!, $after: String) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: $first, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalPullRequest {
          id
          displayId
          displayName
          provider { name }
          reviewers { approvalStatus user { name } }
          status
          title
          url
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const nonEmptyString = z.string().trim().min(1);
const pullRequestStatusSchema = z.enum(["DECLINED", "DRAFT", "MERGED", "OPEN", "UNKNOWN"]);
const reviewerStatusSchema = z.enum(["APPROVED", "NEEDSWORK", "UNAPPROVED"]);
const safeUrlSchema = z.url().refine((value) => new URL(value).protocol === "https:");

const reviewerSchema = z
  .object({
    approvalStatus: reviewerStatusSchema,
    user: z.object({ name: nonEmptyString.max(255) }).passthrough(),
  })
  .passthrough();

const pullRequestNodeSchema = z
  .object({
    __typename: z.literal("ExternalPullRequest"),
    displayId: nonEmptyString.max(255).nullable().optional(),
    displayName: nonEmptyString.max(255).nullable().optional(),
    id: nonEmptyString.max(200),
    provider: z
      .object({ name: nonEmptyString.max(255).nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    reviewers: z.array(z.unknown()).nullable().optional(),
    status: nonEmptyString.nullable().optional(),
    title: nonEmptyString.max(255).nullable().optional(),
    url: safeUrlSchema.nullable().optional(),
  })
  .passthrough();

const connectionSchema = z
  .object({
    // Teamwork Graph returns a null edge when it cannot resolve one linked item, for example
    // because of a permission check; the reason is in the response's `errors`.
    edges: z.array(z.object({ node: z.unknown() }).passthrough().nullable()),
    pageInfo: z
      .object({
        endCursor: nonEmptyString.nullable().optional(),
        hasNextPage: z.boolean(),
      })
      .passthrough(),
  })
  .passthrough();

const graphResponseSchema = z
  .object({
    data: z
      .object({ jiraWorkItemLinkedExternalPullRequests: z.unknown() })
      .passthrough()
      .nullable()
      .optional(),
    errors: z.array(z.unknown()).optional(),
  })
  .passthrough();

export type LinkedPullRequestStatus = z.infer<typeof pullRequestStatusSchema>;
export type LinkedPullRequestReviewerStatus = z.infer<typeof reviewerStatusSchema>;

export interface LinkedPullRequestReviewer {
  approvalStatus: LinkedPullRequestReviewerStatus;
  displayName: string;
}

export interface LinkedPullRequest {
  displayId: string | null;
  id: string;
  providerName: string | null;
  releaseIssueIds: string[];
  reviewers: LinkedPullRequestReviewer[];
  status: LinkedPullRequestStatus;
  title: string;
  url: string | null;
}

export interface LinkedPullRequestSnapshot {
  incompleteIssueCount: number;
  /** Queried release issues whose pull requests could not be fully verified. */
  incompleteIssueIds: string[];
  pullRequests: LinkedPullRequest[];
  queriedIssueCount: number;
  releaseIssueCount: number;
}

export interface LoadLinkedPullRequestsInput {
  cloudId: string;
  releaseWork: JiraReleaseWorkSnapshot;
  userToken: string;
}

export type LoadLinkedPullRequests = (
  input: LoadLinkedPullRequestsInput,
) => Promise<LinkedPullRequestSnapshot>;

export interface TeamworkGraphPullRequestClientOptions {
  concurrency?: number;
  endpoint?: string;
  fetch?: TeamworkGraphFetch;
  maxIssues?: number;
  maxPagesPerIssue?: number;
  /** Called with the cause whenever a page cannot be fully verified. */
  onIncomplete?: ReportTeamworkGraphIncomplete;
  requestTimeoutMs?: number;
}

interface PullRequestPage {
  complete: boolean;
  endCursor?: string;
  hasNextPage: boolean;
  pullRequests: LinkedPullRequest[];
}

interface IssuePullRequests {
  complete: boolean;
  pullRequests: LinkedPullRequest[];
}

interface NormalizedPullRequest {
  complete: boolean;
  pullRequest: LinkedPullRequest;
}

function normalizePullRequest(
  node: z.infer<typeof pullRequestNodeSchema>,
  releaseIssueId: string,
): NormalizedPullRequest {
  const reviewers: LinkedPullRequestReviewer[] = [];
  let complete = true;

  for (const value of node.reviewers ?? []) {
    const reviewer = reviewerSchema.safeParse(value);

    if (!reviewer.success) {
      complete = false;
      continue;
    }

    reviewers.push({
      approvalStatus: reviewer.data.approvalStatus,
      displayName: reviewer.data.user.name,
    });
  }

  const status = pullRequestStatusSchema.safeParse(node.status);

  return {
    complete,
    pullRequest: {
      displayId: node.displayId ?? null,
      id: node.id,
      providerName: node.provider?.name ?? null,
      releaseIssueIds: [releaseIssueId],
      reviewers,
      status: status.success ? status.data : "UNKNOWN",
      title: node.title ?? node.displayName ?? node.displayId ?? "Linked pull request",
      url: node.url ?? null,
    },
  };
}

async function loadPage(
  fetchGraph: TeamworkGraphFetch,
  endpoint: URL,
  input: LoadLinkedPullRequestsInput,
  issueId: string,
  after: string | undefined,
  requestTimeoutMs: number,
  report: ReportTeamworkGraphIncomplete,
): Promise<PullRequestPage | null> {
  const signal = AbortSignal.timeout(requestTimeoutMs);

  try {
    const fail = (
      reason: Parameters<ReportTeamworkGraphIncomplete>[0]["reason"],
      extra: { detail?: string; status?: number } = {},
    ) => report({ issueId, operation: "conforge_linkedPullRequests", reason, ...extra });
    const response = await fetchGraph(endpoint, {
      body: JSON.stringify({
        operationName: "conforge_linkedPullRequests",
        query: LINKED_PULL_REQUESTS_QUERY,
        variables: {
          after: after ?? null,
          first: PAGE_SIZE,
          id: issueAri(input.cloudId, issueId),
        },
      }),
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.userToken}`,
        "content-type": "application/json",
        "x-query-context": `ari:cloud:platform::site/${input.cloudId}`,
      },
      method: "POST",
      signal,
    });

    if (!response.ok) {
      fail("HTTP_ERROR", {
        detail: describeGraphDetail(await response.text().catch(() => "")),
        status: response.status,
      });
      return null;
    }

    const graphResponse = graphResponseSchema.safeParse(await response.json());

    if (!graphResponse.success || !graphResponse.data.data) {
      fail("INVALID_RESPONSE", {
        ...(graphResponse.success && graphResponse.data.errors?.length
          ? { detail: describeGraphDetail(graphResponse.data.errors) }
          : {}),
      });
      return null;
    }

    const connection = connectionSchema.safeParse(
      graphResponse.data.data.jiraWorkItemLinkedExternalPullRequests,
    );

    if (!connection.success) {
      fail("INVALID_CONNECTION", {
        detail: describeGraphDetail({
          errors: graphResponse.data.errors ?? [],
          issues: connection.error.issues,
        }),
      });
      return null;
    }

    const pullRequests: LinkedPullRequest[] = [];
    let complete = !graphResponse.data.errors?.length;

    if (!complete) {
      fail("GRAPHQL_ERRORS", { detail: describeGraphDetail(graphResponse.data.errors) });
    }

    for (const edge of connection.data.edges) {
      if (!edge) {
        fail("INVALID_NODE", { detail: "Teamwork Graph returned a null edge" });
        complete = false;
        continue;
      }

      const node = pullRequestNodeSchema.safeParse(edge.node);

      if (!node.success) {
        fail("INVALID_NODE", { detail: describeGraphDetail(node.error.issues) });
        complete = false;
        continue;
      }

      const normalized = normalizePullRequest(node.data, issueId);
      complete = complete && normalized.complete;
      pullRequests.push(normalized.pullRequest);
    }

    const endCursor = connection.data.pageInfo.endCursor ?? undefined;

    if (connection.data.pageInfo.hasNextPage && !endCursor) {
      complete = false;
    }

    return {
      complete,
      ...(endCursor ? { endCursor } : {}),
      hasNextPage: connection.data.pageInfo.hasNextPage,
      pullRequests,
    };
  } catch (error) {
    report({
      detail: error instanceof Error ? error.message : String(error),
      issueId,
      operation: "conforge_linkedPullRequests",
      reason: "REQUEST_FAILED",
    });
    return null;
  }
}

async function loadIssuePullRequests(
  fetchGraph: TeamworkGraphFetch,
  endpoint: URL,
  input: LoadLinkedPullRequestsInput,
  issueId: string,
  maxPages: number,
  requestTimeoutMs: number,
  report: ReportTeamworkGraphIncomplete,
): Promise<IssuePullRequests> {
  const pullRequests: LinkedPullRequest[] = [];
  const cursors = new Set<string>();
  let after: string | undefined;
  let complete = true;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const page = await loadPage(
      fetchGraph,
      endpoint,
      input,
      issueId,
      after,
      requestTimeoutMs,
      report,
    );

    if (!page) {
      return { complete: false, pullRequests };
    }

    complete = complete && page.complete;
    pullRequests.push(...page.pullRequests);

    if (!page.hasNextPage) {
      return { complete, pullRequests };
    }

    if (!page.endCursor || cursors.has(page.endCursor)) {
      return { complete: false, pullRequests };
    }

    cursors.add(page.endCursor);
    after = page.endCursor;
  }

  return { complete: false, pullRequests };
}

export function createTeamworkGraphPullRequestClient(
  options: TeamworkGraphPullRequestClientOptions = {},
): LoadLinkedPullRequests {
  const fetchGraph = options.fetch ?? fetch;
  const endpoint = httpsEndpoint(options.endpoint ?? TEAMWORK_GRAPH_URL);
  const concurrency = positiveInteger(options.concurrency ?? DEFAULT_CONCURRENCY, "concurrency");
  const maxIssues = positiveInteger(options.maxIssues ?? DEFAULT_MAX_ISSUES, "maxIssues");
  const maxPagesPerIssue = positiveInteger(
    options.maxPagesPerIssue ?? DEFAULT_MAX_PAGES_PER_ISSUE,
    "maxPagesPerIssue",
  );
  const requestTimeoutMs = positiveInteger(
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    "requestTimeoutMs",
  );
  const report: ReportTeamworkGraphIncomplete = options.onIncomplete ?? (() => undefined);

  return async (input) => {
    const issueIds = input.releaseWork.issues.map((issue) => issue.id);
    const queriedIssueIds = issueIds.slice(0, maxIssues);
    const issueResults = await mapWithConcurrency(queriedIssueIds, concurrency, async (issueId) =>
      loadIssuePullRequests(
        fetchGraph,
        endpoint,
        input,
        issueId,
        maxPagesPerIssue,
        requestTimeoutMs,
        report,
      ),
    );
    const pullRequestsById = new Map<string, LinkedPullRequest>();

    for (const result of issueResults) {
      for (const pullRequest of result.pullRequests) {
        const existing = pullRequestsById.get(pullRequest.id);

        if (!existing) {
          pullRequestsById.set(pullRequest.id, pullRequest);
          continue;
        }

        existing.releaseIssueIds = [
          ...new Set([...existing.releaseIssueIds, ...pullRequest.releaseIssueIds]),
        ];
      }
    }

    return {
      incompleteIssueCount:
        issueIds.length -
        queriedIssueIds.length +
        issueResults.filter((result) => !result.complete).length,
      incompleteIssueIds: [
        ...queriedIssueIds.filter((_, index) => !issueResults[index]?.complete),
        ...issueIds.slice(queriedIssueIds.length),
      ],
      pullRequests: [...pullRequestsById.values()],
      queriedIssueCount: queriedIssueIds.length,
      releaseIssueCount: issueIds.length,
    };
  };
}
