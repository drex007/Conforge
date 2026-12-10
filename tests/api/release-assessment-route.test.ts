import { afterEach, describe, expect, it, vi } from "vitest";

import type { LoadReleaseAssessment } from "../../apps/api/src/assessment/service.js";
import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline, unusedRovoAssessmentAction } from "../support/stubs.js";
import { releaseAssessmentSchema } from "../../packages/contracts/src/index.js";

function forgeContext(siteUrl: string | undefined) {
  const context: ForgeInvocationContext = {
    accountId: "account-1",
    apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
    appId: "ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111",
    cloudId: "cloud-1",
    environmentId:
      "ari:cloud:ecosystem::environment/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666",
    environmentType: "DEVELOPMENT",
    installationId: "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
    moduleKey: "conforge-api",
    ...(siteUrl ? { siteUrl } : {}),
  };

  return context;
}

const assessment = {
  checkedAt: "2026-11-30T14:30:00.000Z",
  coverage: [
    {
      checkedItemCount: 1,
      source: "JIRA_RELEASE_WORK" as const,
      status: "COMPLETE" as const,
      summary: "1 release issue checked",
    },
    {
      checkedItemCount: 0,
      source: "JIRA_INCOMING_BLOCKERS" as const,
      status: "COMPLETE" as const,
      summary: "No incoming blocker links found",
    },
    {
      checkedItemCount: 1,
      source: "JIRA_REQUIRED_VERIFICATION" as const,
      status: "COMPLETE" as const,
      summary: "1 required verification checked",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS" as const,
      status: "COMPLETE" as const,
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
  readiness: "READY" as const,
  release: {
    archived: false,
    id: "10001",
    name: "Payments 2.0",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: "2026-12-12",
    released: false,
  },
};

const servers: Array<ReturnType<typeof buildServer>> = [];

function createServer(
  loadReleaseAssessment: LoadReleaseAssessment,
  context: ForgeInvocationContext = forgeContext("https://conforge-test.atlassian.net"),
) {
  const server = buildServer({
    checkProjectPermissions: vi.fn(async () => ({
      canAdministerProject: true,
      canBrowseProject: true,
    })),
    forgeAuthentication: {
      registerInstallation: vi.fn(async () => ({ id: "installation-record-1" })),
      verifyForgeInvocation: vi.fn(async () => context),
    },
    listProjectVersions: vi.fn(),
    loadReleaseAssessment,
    logger: false,
    readinessProbe: async () => undefined,
    releaseTimeline: unusedReleaseTimeline,
    rovoAssessmentAction: unusedRovoAssessmentAction,
  });

  servers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => server.close()));
});

describe("release assessment route", () => {
  it("returns the assessment using only signed context and validated route parameters", async () => {
    const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>(async () => assessment);
    const server = createServer(loadReleaseAssessment);

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "jira-user-token",
      },
      method: "GET",
      url: "/api/projects/PAY/versions/10001/assessment",
    });

    expect(response.statusCode).toBe(200);
    expect(releaseAssessmentSchema.parse(response.json())).toEqual(assessment);
    expect(loadReleaseAssessment).toHaveBeenCalledWith({
      apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
      cloudId: "cloud-1",
      installationRecordId: "installation-record-1",
      projectKey: "PAY",
      reviewUrlForVersion: expect.any(Function),
      siteUrl: "https://conforge-test.atlassian.net",
      userToken: "jira-user-token",
      versionId: "10001",
    });
    const [input] = loadReleaseAssessment.mock.calls[0] ?? [];
    expect(input?.reviewUrlForVersion?.("10000")).toBe(
      "https://conforge-test.atlassian.net/jira/software/projects/PAY/apps/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666/versions/10000",
    );
  });

  it("requires the current Forge user's Jira token", async () => {
    const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>();
    const server = createServer(loadReleaseAssessment);

    const response = await server.inject({
      headers: { authorization: "Bearer valid-fit" },
      method: "GET",
      url: "/api/projects/PAY/versions/10001/assessment",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "FORGE_USER_AUTH_REQUIRED",
        message: "Jira user authorization is required",
      },
    });
    expect(loadReleaseAssessment).not.toHaveBeenCalled();
  });

  it("fails safely when the signed invocation has no Jira site URL", async () => {
    const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>();
    const server = createServer(loadReleaseAssessment, forgeContext(undefined));

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "jira-user-token",
      },
      method: "GET",
      url: "/api/projects/PAY/versions/10001/assessment",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "FORGE_SITE_CONTEXT_REQUIRED",
        message: "Jira site context is required",
      },
    });
    expect(loadReleaseAssessment).not.toHaveBeenCalled();
  });

  it("rejects invalid project or release route parameters", async () => {
    const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>();
    const server = createServer(loadReleaseAssessment);

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "jira-user-token",
      },
      method: "GET",
      url: "/api/projects/%20/versions/10001/assessment",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "INVALID_RELEASE_ASSESSMENT_REQUEST",
        message: "The Jira project key or release ID is invalid",
      },
    });
    expect(loadReleaseAssessment).not.toHaveBeenCalled();
  });
});
