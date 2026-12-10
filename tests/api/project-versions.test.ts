import { afterEach, describe, expect, it, vi } from "vitest";

import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import type { ListProjectVersions } from "../../apps/api/src/jira/versions.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline, unusedRovoAssessmentAction } from "../support/stubs.js";
import { listProjectVersionsResponseSchema } from "../../packages/contracts/src/index.js";

const forgeContext: ForgeInvocationContext = {
  accountId: "account-1",
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  appId: "ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111",
  cloudId: "cloud-1",
  environmentId:
    "ari:cloud:ecosystem::environment/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666",
  environmentType: "DEVELOPMENT",
  installationId: "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
  moduleKey: "conforge-api",
};

const servers: Array<ReturnType<typeof buildServer>> = [];

function createServer(listProjectVersions: ListProjectVersions) {
  const server = buildServer({
    checkProjectPermissions: vi.fn(async () => ({
      canAdministerProject: true,
      canBrowseProject: true,
    })),
    forgeAuthentication: {
      registerInstallation: vi.fn(async () => ({ id: "installation-record-1" })),
      verifyForgeInvocation: vi.fn(async () => forgeContext),
    },
    listProjectVersions,
    loadReleaseAssessment: vi.fn(),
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

describe("project version route", () => {
  it("loads versions with the signed Jira base URL and current user token", async () => {
    const listProjectVersions = vi.fn<ListProjectVersions>(async () => ({
      versions: [
        {
          archived: false,
          id: "10001",
          name: "Payments 2.0",
          projectId: "10000",
          projectKey: "PAY",
          releaseDate: "2026-12-12",
          released: false,
        },
      ],
    }));
    const server = createServer(listProjectVersions);

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "jira-user-token",
      },
      method: "GET",
      url: "/api/projects/PAY/versions",
    });

    expect(response.statusCode).toBe(200);
    expect(listProjectVersionsResponseSchema.parse(response.json())).toEqual({
      versions: [
        {
          archived: false,
          id: "10001",
          name: "Payments 2.0",
          projectId: "10000",
          projectKey: "PAY",
          releaseDate: "2026-12-12",
          released: false,
        },
      ],
    });
    expect(listProjectVersions).toHaveBeenCalledWith({
      apiBaseUrl: forgeContext.apiBaseUrl,
      projectKey: "PAY",
      userToken: "jira-user-token",
    });
  });

  it("requires the Forge user token for Jira calls", async () => {
    const listProjectVersions = vi.fn<ListProjectVersions>();
    const server = createServer(listProjectVersions);

    const response = await server.inject({
      headers: { authorization: "Bearer valid-fit" },
      method: "GET",
      url: "/api/projects/PAY/versions",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "FORGE_USER_AUTH_REQUIRED",
        message: "Jira user authorization is required",
      },
    });
    expect(listProjectVersions).not.toHaveBeenCalled();
  });

  it("rejects an empty project key before calling Jira", async () => {
    const listProjectVersions = vi.fn<ListProjectVersions>();
    const server = createServer(listProjectVersions);

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "jira-user-token",
      },
      method: "GET",
      url: "/api/projects/%20/versions",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: { code: "INVALID_JIRA_PROJECT", message: "The Jira project key is invalid" },
    });
    expect(listProjectVersions).not.toHaveBeenCalled();
  });
});
