import { describe, expect, it, vi } from "vitest";

import { createJiraIncomingBlockerClient } from "../../apps/api/src/jira/blockers.js";
import type {
  JiraIssueLink,
  JiraReleaseWorkItem,
  JiraReleaseWorkSnapshot,
} from "../../apps/api/src/jira/release-work.js";
import type { JiraFetch } from "../../apps/api/src/jira/versions.js";

function link(targetIssueId: string, overrides: Partial<JiraIssueLink> = {}): JiraIssueLink {
  return {
    description: "is blocked by",
    direction: "INWARD",
    id: `link-${targetIssueId}`,
    targetIssueId,
    targetIssueKey: `PLAT-${targetIssueId}`,
    typeId: "10000",
    typeName: "Blocks",
    ...overrides,
  };
}

function releaseIssue(id: string, links: JiraIssueLink[]): JiraReleaseWorkItem {
  return {
    assignee: null,
    hasIssueSecurity: false,
    id,
    key: `PAY-${id}`,
    labels: [],
    links,
    statusCategoryKey: "indeterminate",
    statusCategoryName: "In Progress",
  };
}

function releaseWork(issues: JiraReleaseWorkItem[]): JiraReleaseWorkSnapshot {
  return {
    issues,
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

function blockerResponse(id: string, overrides: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      fields: {
        assignee: { accountId: "account-1", displayName: "Grace Hopper" },
        security: null,
        status: { statusCategory: { key: "indeterminate", name: "In Progress" } },
      },
      id,
      key: `PLAT-${id}`,
      ...overrides,
    }),
    { headers: { "content-type": "application/json" }, status: 200 },
  );
}

const baseInput = {
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  userToken: "jira-user-token",
};

describe("Jira incoming blocker client", () => {
  it("deduplicates and resolves only incoming standard Blocks targets", async () => {
    const fetchJira = vi.fn<JiraFetch>(async () => blockerResponse("20001"));
    const resolveBlockers = createJiraIncomingBlockerClient({ fetch: fetchJira });
    const snapshot = releaseWork([
      releaseIssue("30001", [
        link("20001"),
        link("20002", { direction: "OUTWARD", description: "blocks" }),
        link("20003", { typeName: "Relates" }),
      ]),
      releaseIssue("30002", [link("20001")]),
    ]);

    await expect(resolveBlockers({ ...baseInput, releaseWork: snapshot })).resolves.toEqual({
      blockers: [
        {
          assignee: { accountId: "account-1", displayName: "Grace Hopper" },
          hasIssueSecurity: false,
          id: "20001",
          key: "PLAT-20001",
          statusCategoryKey: "indeterminate",
          statusCategoryName: "In Progress",
        },
      ],
      uniqueTargetCount: 1,
      unverifiedTargetCount: 0,
    });
    expect(fetchJira).toHaveBeenCalledOnce();

    const [url, init] = fetchJira.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/issue/20001?fields=assignee%2Csecurity%2Cstatus",
    );
    expect(init).toMatchObject({
      headers: { authorization: "Bearer jira-user-token" },
      method: "GET",
    });
  });

  it("turns forbidden, missing, failed, and malformed targets into anonymous incomplete counts", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(new Error("private network detail"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "20004", key: "SECRET-4" }), { status: 200 }),
      );
    const resolveBlockers = createJiraIncomingBlockerClient({ concurrency: 1, fetch: fetchJira });
    const snapshot = releaseWork([
      releaseIssue("30001", [link("20001"), link("20002"), link("20003"), link("20004")]),
    ]);

    const result = await resolveBlockers({ ...baseInput, releaseWork: snapshot });

    expect(result).toEqual({
      blockers: [],
      uniqueTargetCount: 4,
      unverifiedTargetCount: 4,
    });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.stringify(result)).not.toContain("private network detail");
  });

  it("marks targets beyond the scan cap as unverified without requesting them", async () => {
    const fetchJira = vi.fn<JiraFetch>(async (request) => {
      const id = new URL(String(request)).pathname.split("/").at(-1) ?? "";
      return blockerResponse(id);
    });
    const resolveBlockers = createJiraIncomingBlockerClient({
      fetch: fetchJira,
      maxTargets: 2,
    });
    const snapshot = releaseWork([
      releaseIssue("30001", [link("20001"), link("20002"), link("20003")]),
    ]);

    await expect(resolveBlockers({ ...baseInput, releaseWork: snapshot })).resolves.toMatchObject({
      uniqueTargetCount: 3,
      unverifiedTargetCount: 1,
    });
    expect(fetchJira).toHaveBeenCalledTimes(2);
  });

  it("bounds concurrent Jira requests", async () => {
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const fetchJira = vi.fn<JiraFetch>(async (request) => {
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 5));
      activeRequests -= 1;
      const id = new URL(String(request)).pathname.split("/").at(-1) ?? "";
      return blockerResponse(id);
    });
    const resolveBlockers = createJiraIncomingBlockerClient({
      concurrency: 2,
      fetch: fetchJira,
    });
    const snapshot = releaseWork([
      releaseIssue("30001", [link("20001"), link("20002"), link("20003"), link("20004")]),
    ]);

    await resolveBlockers({ ...baseInput, releaseWork: snapshot });

    expect(maximumActiveRequests).toBe(2);
  });

  it("does not call Jira when no supported incoming blocker links exist", async () => {
    const fetchJira = vi.fn<JiraFetch>();
    const resolveBlockers = createJiraIncomingBlockerClient({ fetch: fetchJira });

    await expect(
      resolveBlockers({ ...baseInput, releaseWork: releaseWork([releaseIssue("30001", [])]) }),
    ).resolves.toEqual({
      blockers: [],
      uniqueTargetCount: 0,
      unverifiedTargetCount: 0,
    });
    expect(fetchJira).not.toHaveBeenCalled();
  });

  it("rejects invalid safety limits at construction time", () => {
    expect(() => createJiraIncomingBlockerClient({ concurrency: 0 })).toThrow(
      "concurrency must be a positive integer",
    );
    expect(() => createJiraIncomingBlockerClient({ maxTargets: 1.5 })).toThrow(
      "maxTargets must be a positive integer",
    );
  });
});
