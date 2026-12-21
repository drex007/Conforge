import { describe, expect, it, vi } from "vitest";

import type {
  JiraReleaseWorkItem,
  JiraReleaseWorkSnapshot,
} from "../../apps/api/src/jira/release-work.js";
import {
  createTeamworkGraphPullRequestClient,
  LINKED_PULL_REQUESTS_QUERY,
  type TeamworkGraphFetch,
} from "../../apps/api/src/teamwork-graph/pull-requests.js";

function releaseIssue(id: string): JiraReleaseWorkItem {
  return {
    assignee: null,
    hasIssueSecurity: false,
    id,
    key: `PAY-${id}`,
    labels: [],
    links: [],
    statusCategoryKey: "indeterminate",
    statusCategoryName: "In Progress",
  };
}

function releaseWork(issueIds: string[]): JiraReleaseWorkSnapshot {
  return {
    issues: issueIds.map(releaseIssue),
    release: {
      archived: false,
      id: "10001",
      name: "Payments 2.0",
      projectId: "10000",
      projectKey: "PAY",
      releaseDate: null,
      released: false,
    },
  };
}

function pullRequestNode(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    __typename: "ExternalPullRequest",
    displayId: `#${id}`,
    displayName: `Fallback ${id}`,
    id: `ari:cloud:github::pull-request/${id}`,
    provider: { name: "GitHub" },
    reviewers: [
      {
        approvalStatus: "UNAPPROVED",
        user: { name: "Katherine Johnson" },
      },
    ],
    status: "OPEN",
    title: `PR ${id}`,
    url: `https://github.com/example/repo/pull/${id}`,
    ...overrides,
  };
}

function graphResponse(
  nodes: unknown[],
  options: { endCursor?: string | null; errors?: unknown[]; hasNextPage?: boolean } = {},
): Response {
  return new Response(
    JSON.stringify({
      data: {
        jiraWorkItemLinkedExternalPullRequests: {
          edges: nodes.map((node) => ({ node })),
          pageInfo: {
            endCursor: options.endCursor ?? null,
            hasNextPage: options.hasNextPage ?? false,
          },
        },
      },
      ...(options.errors ? { errors: options.errors } : {}),
    }),
    { headers: { "content-type": "application/json" }, status: 200 },
  );
}

const baseInput = {
  cloudId: "a436116f-02ce-4520-8fbb-7301462a1674",
  userToken: "forge-user-token",
};

describe("Teamwork Graph pull request client", () => {
  it("pages each issue, normalizes pull requests, and deduplicates shared results", async () => {
    const fetchGraph = vi
      .fn<TeamworkGraphFetch>()
      .mockResolvedValueOnce(
        graphResponse([pullRequestNode("1")], { endCursor: "issue-1-page-2", hasNextPage: true }),
      )
      .mockResolvedValueOnce(
        graphResponse([
          pullRequestNode("2", {
            displayId: null,
            provider: null,
            status: "MERGED",
            title: null,
            url: null,
          }),
        ]),
      )
      .mockResolvedValueOnce(graphResponse([pullRequestNode("1")]));
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      concurrency: 1,
      fetch: fetchGraph,
    });

    await expect(
      loadPullRequests({ ...baseInput, releaseWork: releaseWork(["30001", "30002"]) }),
    ).resolves.toEqual({
      incompleteIssueCount: 0,
      incompleteIssueIds: [],
      pullRequests: [
        {
          displayId: "#1",
          id: "ari:cloud:github::pull-request/1",
          providerName: "GitHub",
          releaseIssueIds: ["30001", "30002"],
          reviewers: [{ approvalStatus: "UNAPPROVED", displayName: "Katherine Johnson" }],
          status: "OPEN",
          title: "PR 1",
          url: "https://github.com/example/repo/pull/1",
        },
        {
          displayId: null,
          id: "ari:cloud:github::pull-request/2",
          providerName: null,
          releaseIssueIds: ["30001"],
          reviewers: [{ approvalStatus: "UNAPPROVED", displayName: "Katherine Johnson" }],
          status: "MERGED",
          title: "Fallback 2",
          url: null,
        },
      ],
      queriedIssueCount: 2,
      releaseIssueCount: 2,
    });
    expect(fetchGraph).toHaveBeenCalledTimes(3);

    const [url, init] = fetchGraph.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.atlassian.com/graphql/twg");
    expect(init).toMatchObject({
      headers: {
        authorization: "Bearer forge-user-token",
        "x-query-context": "ari:cloud:platform::site/a436116f-02ce-4520-8fbb-7301462a1674",
      },
      method: "POST",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      operationName: "conforge_linkedPullRequests",
      query: LINKED_PULL_REQUESTS_QUERY,
      variables: {
        after: null,
        first: 25,
        id: "ari:cloud:jira:a436116f-02ce-4520-8fbb-7301462a1674:issue/30001",
      },
    });
    const [, secondInit] = fetchGraph.mock.calls[1] ?? [];
    expect(JSON.parse(String(secondInit?.body)).variables.after).toBe("issue-1-page-2");
  });

  it("keeps valid partial data while GraphQL errors mark issue coverage incomplete", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>(async () =>
      graphResponse([pullRequestNode("1"), null], {
        errors: [{ message: "restricted field detail" }],
      }),
    );
    const loadPullRequests = createTeamworkGraphPullRequestClient({ fetch: fetchGraph });

    const result = await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001"]),
    });

    expect(result).toMatchObject({
      incompleteIssueCount: 1,
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    });
    expect(result.pullRequests).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("restricted field detail");
  });

  it("preserves a PR with an unknown future state while malformed reviewers mark coverage incomplete", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>(async () =>
      graphResponse([
        pullRequestNode("1", {
          reviewers: [
            { approvalStatus: "APPROVED", user: { name: "Dorothy Vaughan" } },
            { approvalStatus: "PENDING", user: { name: "Mary Jackson" } },
          ],
          status: "SUPERSEDED",
        }),
      ]),
    );
    const loadPullRequests = createTeamworkGraphPullRequestClient({ fetch: fetchGraph });

    const result = await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001"]),
    });

    expect(result.incompleteIssueCount).toBe(1);
    expect(result.pullRequests[0]).toMatchObject({
      reviewers: [{ approvalStatus: "APPROVED", displayName: "Dorothy Vaughan" }],
      status: "UNKNOWN",
    });
  });

  it("marks HTTP, network, and malformed responses incomplete without exposing details", async () => {
    const fetchGraph = vi
      .fn<TeamworkGraphFetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockRejectedValueOnce(new Error("private network detail"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: null }), { status: 200 }));
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      concurrency: 1,
      fetch: fetchGraph,
    });

    const result = await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001", "30002", "30003"]),
    });

    expect(result).toEqual({
      incompleteIssueCount: 3,
      incompleteIssueIds: ["30001", "30002", "30003"],
      pullRequests: [],
      queriedIssueCount: 3,
      releaseIssueCount: 3,
    });
    expect(JSON.stringify(result)).not.toContain("private network detail");
  });

  it("reports why each issue's evidence is incomplete to the diagnostic hook", async () => {
    const fetchGraph = vi
      .fn<TeamworkGraphFetch>()
      .mockResolvedValueOnce(new Response("scope not granted", { status: 403 }))
      .mockRejectedValueOnce(new Error("connect ETIMEDOUT"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: null }), { status: 200 }))
      .mockResolvedValueOnce(graphResponse([], { errors: [{ message: "provider not linked" }] }));
    const onIncomplete = vi.fn();
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      concurrency: 1,
      fetch: fetchGraph,
      onIncomplete,
    });

    await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001", "30002", "30003", "30004"]),
    });

    expect(onIncomplete.mock.calls.map(([evidence]) => evidence)).toEqual([
      {
        detail: "scope not granted",
        issueId: "30001",
        operation: "conforge_linkedPullRequests",
        reason: "HTTP_ERROR",
        status: 403,
      },
      {
        detail: "connect ETIMEDOUT",
        issueId: "30002",
        operation: "conforge_linkedPullRequests",
        reason: "REQUEST_FAILED",
      },
      { issueId: "30003", operation: "conforge_linkedPullRequests", reason: "INVALID_RESPONSE" },
      {
        detail: '[{"message":"provider not linked"}]',
        issueId: "30004",
        operation: "conforge_linkedPullRequests",
        reason: "GRAPHQL_ERRORS",
      },
    ]);
    expect(JSON.stringify(onIncomplete.mock.calls)).not.toContain(baseInput.userToken);
  });

  it("keeps resolvable pull requests when Teamwork Graph returns null edges", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              jiraWorkItemLinkedExternalPullRequests: {
                edges: [null, { node: pullRequestNode("1") }],
                pageInfo: { endCursor: null, hasNextPage: false },
              },
            },
            errors: [{ message: "Not permitted to view this pull request" }],
          }),
          { headers: { "content-type": "application/json" }, status: 200 },
        ),
    );
    const onIncomplete = vi.fn();
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      fetch: fetchGraph,
      onIncomplete,
    });

    const result = await loadPullRequests({ ...baseInput, releaseWork: releaseWork(["30001"]) });

    expect(result.incompleteIssueCount).toBe(1);
    expect(result.pullRequests).toHaveLength(1);
    expect(onIncomplete.mock.calls.map(([evidence]) => evidence.reason)).toEqual([
      "GRAPHQL_ERRORS",
      "INVALID_NODE",
    ]);
    expect(onIncomplete.mock.calls[0]?.[0].detail).toContain("Not permitted");
  });

  it("marks release issues beyond the scan cap as incomplete without querying them", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>(async () => graphResponse([]));
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      fetch: fetchGraph,
      maxIssues: 2,
    });

    await expect(
      loadPullRequests({
        ...baseInput,
        releaseWork: releaseWork(["30001", "30002", "30003"]),
      }),
    ).resolves.toEqual({
      incompleteIssueCount: 1,
      incompleteIssueIds: ["30003"],
      pullRequests: [],
      queriedIssueCount: 2,
      releaseIssueCount: 3,
    });
    expect(fetchGraph).toHaveBeenCalledTimes(2);
  });

  it("marks a still-paginated query incomplete at the page cap", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>(async () =>
      graphResponse([pullRequestNode("1")], { endCursor: "more", hasNextPage: true }),
    );
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      fetch: fetchGraph,
      maxPagesPerIssue: 1,
    });

    const result = await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001"]),
    });

    expect(result.incompleteIssueCount).toBe(1);
    expect(result.pullRequests).toHaveLength(1);
  });

  it("bounds concurrent issue queries", async () => {
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetchGraph = vi.fn<TeamworkGraphFetch>(async () => {
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 5));
      activeRequests -= 1;
      return graphResponse([]);
    });
    const loadPullRequests = createTeamworkGraphPullRequestClient({
      concurrency: 2,
      fetch: fetchGraph,
    });

    await loadPullRequests({
      ...baseInput,
      releaseWork: releaseWork(["30001", "30002", "30003", "30004"]),
    });

    expect(maximumActiveRequests).toBe(2);
  });

  it("returns complete empty evidence without a Graph request for an empty release", async () => {
    const fetchGraph = vi.fn<TeamworkGraphFetch>();
    const loadPullRequests = createTeamworkGraphPullRequestClient({ fetch: fetchGraph });

    await expect(loadPullRequests({ ...baseInput, releaseWork: releaseWork([]) })).resolves.toEqual(
      {
        incompleteIssueCount: 0,
        incompleteIssueIds: [],
        pullRequests: [],
        queriedIssueCount: 0,
        releaseIssueCount: 0,
      },
    );
    expect(fetchGraph).not.toHaveBeenCalled();
  });

  it("rejects unsafe endpoints and invalid safety limits", () => {
    expect(() =>
      createTeamworkGraphPullRequestClient({ endpoint: "http://api.atlassian.test/graphql" }),
    ).toThrow("Teamwork Graph endpoint must use HTTPS");
    expect(() => createTeamworkGraphPullRequestClient({ concurrency: 0 })).toThrow(
      "concurrency must be a positive integer",
    );
    expect(() => createTeamworkGraphPullRequestClient({ maxPagesPerIssue: 1.5 })).toThrow(
      "maxPagesPerIssue must be a positive integer",
    );
  });
});
