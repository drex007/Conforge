import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  enableTheme: vi.fn(),
  getContext: vi.fn(),
  invokeRemote: vi.fn(),
}));

vi.mock("@forge/bridge", () => ({
  invokeRemote: bridge.invokeRemote,
  view: {
    getContext: bridge.getContext,
    theme: { enable: bridge.enableTheme },
  },
}));

import { loadForgeShell, loadReleaseAssessment } from "../../apps/frontend/src/forge/client.js";

const forgeContext = {
  accountId: "account-1",
  cloudId: "cloud-1",
  extension: { project: { id: "10000", key: "PAY", type: "software" } },
  siteUrl: "https://example.atlassian.net",
};

const release = {
  archived: false,
  id: "10001",
  name: "Payments 2.0",
  projectId: "10000",
  projectKey: "PAY",
  releaseDate: "2026-12-12",
  released: false,
};

const assessment = {
  checkedAt: "2026-11-30T14:30:00.000Z",
  coverage: [
    {
      checkedItemCount: 1,
      source: "JIRA_RELEASE_WORK",
      status: "COMPLETE",
      summary: "1 release issue checked",
    },
    {
      checkedItemCount: 0,
      source: "JIRA_INCOMING_BLOCKERS",
      status: "COMPLETE",
      summary: "No incoming blocker links found",
    },
    {
      checkedItemCount: 1,
      source: "JIRA_REQUIRED_VERIFICATION",
      status: "COMPLETE",
      summary: "1 required verification checked",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS",
      status: "COMPLETE",
      summary: "No linked pull requests found",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
      status: "COMPLETE" as const,
      summary: "No linked deployments found",
    },
  ],
  findings: [],
  areaTags: [],
  historicalMatches: [],
  historyStatus: "AVAILABLE" as const,
  readiness: "READY",
  release,
};

beforeEach(() => {
  vi.resetAllMocks();
  bridge.enableTheme.mockResolvedValue(undefined);
  bridge.getContext.mockResolvedValue(forgeContext);
});

describe("Forge release client", () => {
  it("establishes a session and loads versions for the context project", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({ body: { versions: [release] }, status: 200 });

    await expect(loadForgeShell()).resolves.toMatchObject({
      apiStatus: "connected",
      context: { cloudId: "cloud-1", project: { id: "10000", key: "PAY" } },
      versions: [release],
    });
    expect(bridge.enableTheme).toHaveBeenCalledOnce();
    expect(bridge.invokeRemote).toHaveBeenNthCalledWith(1, {
      method: "GET",
      path: "/api/session",
    });
    expect(bridge.invokeRemote).toHaveBeenNthCalledWith(2, {
      method: "GET",
      path: "/api/projects/PAY/versions",
    });
  });

  it("rejects versions that do not belong to the context project", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({
        body: { versions: [{ ...release, projectId: "20000", projectKey: "OTHER" }] },
        status: 200,
      });

    await expect(loadForgeShell()).rejects.toThrow(
      "The Jira project and release contexts do not match",
    );
  });

  it("turns Jira permission failures into a useful page message", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({ body: {}, status: 403 });

    await expect(loadForgeShell()).rejects.toThrow(
      "You do not have permission to browse releases in this Jira project.",
    );
  });

  it("loads and validates an assessment for the selected release", async () => {
    bridge.invokeRemote.mockResolvedValueOnce({ body: assessment, status: 200 });

    await expect(loadReleaseAssessment("PAY", "10001")).resolves.toEqual(assessment);
    expect(bridge.invokeRemote).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/projects/PAY/versions/10001/assessment",
    });
  });

  it("rejects an assessment for a different release context", async () => {
    bridge.invokeRemote.mockResolvedValueOnce({
      body: { ...assessment, release: { ...release, id: "10002" } },
      status: 200,
    });

    await expect(loadReleaseAssessment("PAY", "10001")).rejects.toThrow(
      "The selected release and assessment contexts do not match",
    );
  });

  it("turns retryable assessment failures into a useful message", async () => {
    bridge.invokeRemote.mockResolvedValueOnce({ body: {}, status: 504 });

    await expect(loadReleaseAssessment("PAY", "10001")).rejects.toThrow(
      "Release evidence is temporarily unavailable. Please try again.",
    );
  });
});
