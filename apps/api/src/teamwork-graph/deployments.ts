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

const PAGE_SIZE = 25;
const DEFAULT_CONCURRENCY = 3;
const DEFAULT_MAX_ISSUES = 100;
const DEFAULT_MAX_PAGES_PER_ISSUE = 10;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export const LINKED_DEPLOYMENTS_QUERY = `query conforge_linkedDeployments($id: ID!, $first: Int!, $after: String) {
  jiraWorkItemLinkedExternalDeployments(id: $id, first: $first, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalDeployment {
          id
          displayName
          state
          url
          lastUpdatedAt
          deploymentSequenceNumber
          environment { id displayName type }
          pipeline { id displayName }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const nonEmptyString = z.string().trim().min(1);
const deploymentStateSchema = z.enum([
  "CANCELLED",
  "FAILED",
  "IN_PROGRESS",
  "PENDING",
  "ROLLED_BACK",
  "SUCCESSFUL",
  "UNKNOWN",
]);
const environmentTypeSchema = z.enum([
  "DEVELOPMENT",
  "PRODUCTION",
  "STAGING",
  "TESTING",
  "UNMAPPED",
]);
const safeUrlSchema = z.url().refine((value) => new URL(value).protocol === "https:");

const deploymentNodeSchema = z
  .object({
    __typename: z.literal("ExternalDeployment"),
    deploymentSequenceNumber: z.number().int().nullable().optional(),
    displayName: nonEmptyString.max(255).nullable().optional(),
    environment: z
      .object({
        displayName: nonEmptyString.max(255).nullable().optional(),
        id: nonEmptyString.max(255).nullable().optional(),
        type: nonEmptyString.nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    id: nonEmptyString.max(200),
    lastUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    pipeline: z
      .object({
        displayName: nonEmptyString.max(255).nullable().optional(),
        id: nonEmptyString.max(255).nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    state: nonEmptyString.nullable().optional(),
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
      .object({ jiraWorkItemLinkedExternalDeployments: z.unknown() })
      .passthrough()
      .nullable()
      .optional(),
    errors: z.array(z.unknown()).optional(),
  })
  .passthrough();

export type LinkedDeploymentState = z.infer<typeof deploymentStateSchema>;
export type LinkedEnvironmentType = z.infer<typeof environmentTypeSchema>;

export interface LinkedDeployment {
  environmentKey: string;
  environmentName: string;
  environmentType: LinkedEnvironmentType;
  id: string;
  lastUpdatedAt: string | null;
  name: string;
  pipelineName: string | null;
  releaseIssueIds: string[];
  sequenceNumber: number | null;
  state: LinkedDeploymentState;
  url: string | null;
}

export interface LinkedDeploymentSnapshot {
  deployments: LinkedDeployment[];
  incompleteIssueCount: number;
  /** Queried release issues whose deployments could not be fully verified. */
  incompleteIssueIds: string[];
  queriedIssueCount: number;
  releaseIssueCount: number;
}

export interface LoadLinkedDeploymentsInput {
  cloudId: string;
  releaseWork: JiraReleaseWorkSnapshot;
  userToken: string;
}

export type LoadLinkedDeployments = (
  input: LoadLinkedDeploymentsInput,
) => Promise<LinkedDeploymentSnapshot>;

export interface TeamworkGraphDeploymentClientOptions {
  concurrency?: number;
  endpoint?: string;
  fetch?: TeamworkGraphFetch;
  maxIssues?: number;
  maxPagesPerIssue?: number;
  /** Called with the cause whenever a page cannot be fully verified. */
  onIncomplete?: ReportTeamworkGraphIncomplete;
  requestTimeoutMs?: number;
}

interface DeploymentPage {
  complete: boolean;
  deployments: LinkedDeployment[];
  endCursor?: string;
  hasNextPage: boolean;
}

function normalizeDeployment(
  node: z.infer<typeof deploymentNodeSchema>,
  releaseIssueId: string,
): LinkedDeployment {
  const state = deploymentStateSchema.safeParse(node.state);
  const environmentType = environmentTypeSchema.safeParse(node.environment?.type);
  const environmentName =
    node.environment?.displayName ??
    (environmentType.success ? environmentType.data.toLowerCase() : "unmapped");
  const pipelineName = node.pipeline?.displayName ?? null;

  return {
    // Deployments are compared per pipeline and environment to find the latest state.
    environmentKey: [
      node.pipeline?.id ?? pipelineName ?? "",
      node.environment?.id ?? environmentName,
    ].join("|"),
    environmentName,
    environmentType: environmentType.success ? environmentType.data : "UNMAPPED",
    id: node.id,
    lastUpdatedAt: node.lastUpdatedAt ?? null,
    name: node.displayName ?? pipelineName ?? "Linked deployment",
    pipelineName,
    releaseIssueIds: [releaseIssueId],
    sequenceNumber: node.deploymentSequenceNumber ?? null,
    state: state.success ? state.data : "UNKNOWN",
    url: node.url ?? null,
  };
}

async function loadPage(
  fetchGraph: TeamworkGraphFetch,
  endpoint: URL,
  input: LoadLinkedDeploymentsInput,
  issueId: string,
  after: string | undefined,
  requestTimeoutMs: number,
  report: ReportTeamworkGraphIncomplete,
): Promise<DeploymentPage | null> {
  try {
    const fail = (
      reason: Parameters<ReportTeamworkGraphIncomplete>[0]["reason"],
      extra: { detail?: string; status?: number } = {},
    ) => report({ issueId, operation: "conforge_linkedDeployments", reason, ...extra });
    const response = await fetchGraph(endpoint, {
      body: JSON.stringify({
        operationName: "conforge_linkedDeployments",
        query: LINKED_DEPLOYMENTS_QUERY,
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
      signal: AbortSignal.timeout(requestTimeoutMs),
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
      graphResponse.data.data.jiraWorkItemLinkedExternalDeployments,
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

    const deployments: LinkedDeployment[] = [];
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

      const node = deploymentNodeSchema.safeParse(edge.node);

      if (!node.success) {
        fail("INVALID_NODE", { detail: describeGraphDetail(node.error.issues) });
        complete = false;
        continue;
      }

      deployments.push(normalizeDeployment(node.data, issueId));
    }

    const endCursor = connection.data.pageInfo.endCursor ?? undefined;

    if (connection.data.pageInfo.hasNextPage && !endCursor) {
      complete = false;
    }

    return {
      complete,
      deployments,
      ...(endCursor ? { endCursor } : {}),
      hasNextPage: connection.data.pageInfo.hasNextPage,
    };
  } catch (error) {
    report({
      detail: error instanceof Error ? error.message : String(error),
      issueId,
      operation: "conforge_linkedDeployments",
      reason: "REQUEST_FAILED",
    });
    return null;
  }
}

async function loadIssueDeployments(
  fetchGraph: TeamworkGraphFetch,
  endpoint: URL,
  input: LoadLinkedDeploymentsInput,
  issueId: string,
  maxPages: number,
  requestTimeoutMs: number,
  report: ReportTeamworkGraphIncomplete,
): Promise<{ complete: boolean; deployments: LinkedDeployment[] }> {
  const deployments: LinkedDeployment[] = [];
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
      return { complete: false, deployments };
    }

    complete = complete && page.complete;
    deployments.push(...page.deployments);

    if (!page.hasNextPage) {
      return { complete, deployments };
    }

    if (!page.endCursor || cursors.has(page.endCursor)) {
      return { complete: false, deployments };
    }

    cursors.add(page.endCursor);
    after = page.endCursor;
  }

  return { complete: false, deployments };
}

/**
 * Loads deployments linked to each release issue with Teamwork Graph's curated
 * `jiraWorkItemLinkedExternalDeployments` query under the caller's identity. Errors, partial
 * GraphQL errors, timeouts, and scan limits keep verified results and mark coverage incomplete.
 */
export function createTeamworkGraphDeploymentClient(
  options: TeamworkGraphDeploymentClientOptions = {},
): LoadLinkedDeployments {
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
    const results = await mapWithConcurrency(queriedIssueIds, concurrency, async (issueId) =>
      loadIssueDeployments(
        fetchGraph,
        endpoint,
        input,
        issueId,
        maxPagesPerIssue,
        requestTimeoutMs,
        report,
      ),
    );
    const deploymentsById = new Map<string, LinkedDeployment>();

    for (const result of results) {
      for (const deployment of result.deployments) {
        const existing = deploymentsById.get(deployment.id);

        if (!existing) {
          deploymentsById.set(deployment.id, deployment);
          continue;
        }

        existing.releaseIssueIds = [
          ...new Set([...existing.releaseIssueIds, ...deployment.releaseIssueIds]),
        ];
      }
    }

    return {
      deployments: [...deploymentsById.values()],
      incompleteIssueCount:
        issueIds.length -
        queriedIssueIds.length +
        results.filter((result) => !result.complete).length,
      incompleteIssueIds: [
        ...queriedIssueIds.filter((_, index) => !results[index]?.complete),
        ...issueIds.slice(queriedIssueIds.length),
      ],
      queriedIssueCount: queriedIssueIds.length,
      releaseIssueCount: issueIds.length,
    };
  };
}
