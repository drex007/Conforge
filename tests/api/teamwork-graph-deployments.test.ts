import { describe, expect, it, vi } from "vitest";

import type { JiraReleaseWorkSnapshot } from "../../apps/api/src/jira/release-work.js";
import {
  createTeamworkGraphDeploymentClient,
  LINKED_DEPLOYMENTS_QUERY,
} from "../../apps/api/src/teamwork-graph/deployments.js";

function releaseWork(issueIds: string[]): JiraReleaseWorkSnapshot {
  return {
    issues: issueIds.map((id) => ({
      assignee: null,
      hasIssueSecurity: false,
      id,
      key: `PAY-${id}`,
      labels: [],
      links: [],
      statusCategoryKey: "done",
      statusCategoryName: "Done",
    })),
    release: {
      archived: false,
      id: "10001",
      name: "Card Issuance 2.4",
      projectId: "10000",
      projectKey: "PAY",
      releaseDate: null,
      released: false,
    },
  };
}

function node(id: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: "ExternalDeployment",
    deploymentSequenceNumber: 7,
    displayName: `Deploy ${id}`,
    environment: { displayName: "production", id: "env-prod", type: "PRODUCTION" },
    id,
    lastUpdatedAt: "2026-12-01T10:00:00Z",
    pipeline: { displayName: "payments-api", id: "pipe-1" },
    state: "SUCCESSFUL",
    url: `https://ci.example.com/deployments/${id}`,
    ...overrides,
  };
}

function graphPage(nodes: unknown[], pageInfo = { endCursor: null, hasNextPage: false }) {
  return new Response(
    JSON.stringify({
      data: {
        jiraWorkItemLinkedExternalDeployments: { edges: nodes.map((n) => ({ node: n })), pageInfo },
      },
    }),
    { status: 200 },
  );
}

const input = (issueIds: string[]) => ({
  cloudId: "cloud-1",
  releaseWork: releaseWork(issueIds),
  userToken: "user-token",
});

describe("Teamwork Graph deployment client", () => {
  it("queries the curated work item deployments field with the issue ARI and user token", async () => {
    const fetchGraph = vi.fn(async () => graphPage([node("d1")]));
    const load = createTeamworkGraphDeploymentClient({ fetch: fetchGraph });

    const snapshot = await load(input(["30001"]));

    expect(snapshot).toEqual({
      deployments: [
        {
          environmentKey: "pipe-1|env-prod",
          environmentName: "production",
          environmentType: "PRODUCTION",
          id: "d1",
          lastUpdatedAt: "2026-12-01T10:00:00Z",
          name: "Deploy d1",
          pipelineName: "payments-api",
          releaseIssueIds: ["30001"],
          sequenceNumber: 7,
          state: "SUCCESSFUL",
          url: "https://ci.example.com/deployments/d1",
        },
      ],
      incompleteIssueCount: 0,
      incompleteIssueIds: [],
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    });
    const [, init] = fetchGraph.mock.calls[0] as unknown as [URL, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.query).toBe(LINKED_DEPLOYMENTS_QUERY);
    expect(body.variables).toEqual({
      after: null,
      first: 25,
      id: "ari:cloud:jira:cloud-1:issue/30001",
    });
    expect(init.headers).toMatchObject({ authorization: "Bearer user-token" });
  });

  it("follows pages and deduplicates deployments shared by release issues", async () => {
    const fetchGraph = vi
      .fn()
      .mockResolvedValueOnce(graphPage([node("d1")], { endCursor: "c1", hasNextPage: true }))
      .mockResolvedValueOnce(graphPage([node("d2")]))
      .mockResolvedValueOnce(graphPage([node("d1")]));
    const load = createTeamworkGraphDeploymentClient({ concurrency: 1, fetch: fetchGraph });

    const snapshot = await load(input(["30001", "30002"]));

    expect(snapshot.deployments.map((deployment) => deployment.id)).toEqual(["d1", "d2"]);
    expect(snapshot.deployments[0]?.releaseIssueIds).toEqual(["30001", "30002"]);
    expect(snapshot.incompleteIssueCount).toBe(0);
  });

  it("normalizes unknown states and environment types", async () => {
    const load = createTeamworkGraphDeploymentClient({
      fetch: vi.fn(async () =>
        graphPage([node("d1", { environment: null, pipeline: null, state: "NEW_STATE" })]),
      ),
    });

    const [deployment] = (await load(input(["30001"]))).deployments;

    expect(deployment).toMatchObject({
      environmentName: "unmapped",
      environmentType: "UNMAPPED",
      state: "UNKNOWN",
    });
  });

  it.each([
    ["an HTTP error", async () => new Response("{}", { status: 500 })],
    [
      "a GraphQL partial error",
      async () =>
        new Response(
          JSON.stringify({
            data: {
              jiraWorkItemLinkedExternalDeployments: {
                edges: [],
                pageInfo: { endCursor: null, hasNextPage: false },
              },
            },
            errors: [{ message: "partial" }],
          }),
        ),
    ],
    ["an invalid node", async () => graphPage([{ __typename: "ExternalDeployment" }])],
    ["a network failure", async () => Promise.reject(new Error("offline"))],
  ])("marks coverage incomplete for %s", async (_label, response) => {
    const load = createTeamworkGraphDeploymentClient({ fetch: vi.fn(response) });

    await expect(load(input(["30001"]))).resolves.toMatchObject({ incompleteIssueCount: 1 });
  });

  it("counts release issues beyond the scan limit as incomplete", async () => {
    const load = createTeamworkGraphDeploymentClient({
      fetch: vi.fn(async () => graphPage([])),
      maxIssues: 1,
    });

    await expect(load(input(["30001", "30002"]))).resolves.toMatchObject({
      incompleteIssueCount: 1,
      queriedIssueCount: 1,
      releaseIssueCount: 2,
    });
  });

  it("reports an HTTP failure to the diagnostic hook and marks the issue incomplete", async () => {
    const onIncomplete = vi.fn();
    const load = createTeamworkGraphDeploymentClient({
      fetch: vi.fn(async () => new Response("Unauthorized", { status: 401 })),
      onIncomplete,
    });

    await expect(load(input(["30001"]))).resolves.toMatchObject({ incompleteIssueCount: 1 });
    expect(onIncomplete).toHaveBeenCalledWith({
      detail: "Unauthorized",
      issueId: "30001",
      operation: "conforge_linkedDeployments",
      reason: "HTTP_ERROR",
      status: 401,
    });
  });
});
