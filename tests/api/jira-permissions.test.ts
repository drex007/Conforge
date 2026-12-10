import { afterEach, describe, expect, it, vi } from "vitest";

import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import { createJiraPermissionClient } from "../../apps/api/src/jira/permissions.js";
import type { CheckProjectPermissions } from "../../apps/api/src/jira/permissions.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline, unusedRovoAssessmentAction } from "../support/stubs.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

const input = {
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  projectKey: "PAY",
  userToken: "jira-user-token",
};

describe("Jira permission client", () => {
  it("reads browse and administer permissions with the caller's token", async () => {
    const fetchJira = vi.fn(async () =>
      jsonResponse({
        permissions: {
          ADMINISTER_PROJECTS: { havePermission: true, key: "ADMINISTER_PROJECTS" },
          BROWSE_PROJECTS: { havePermission: true, key: "BROWSE_PROJECTS" },
        },
      }),
    );
    const check = createJiraPermissionClient({ fetch: fetchJira });

    await expect(check(input)).resolves.toEqual({
      canAdministerProject: true,
      canBrowseProject: true,
    });

    const [url, init] = fetchJira.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/mypermissions?projectKey=PAY&permissions=BROWSE_PROJECTS%2CADMINISTER_PROJECTS",
    );
    expect(init.headers).toMatchObject({ authorization: "Bearer jira-user-token" });
  });

  it("never grants administration without browse access", async () => {
    const check = createJiraPermissionClient({
      fetch: vi.fn(async () =>
        jsonResponse({
          permissions: {
            ADMINISTER_PROJECTS: { havePermission: true },
            BROWSE_PROJECTS: { havePermission: false },
          },
        }),
      ),
    });

    await expect(check(input)).resolves.toEqual({
      canAdministerProject: false,
      canBrowseProject: false,
    });
  });

  it("treats missing permission entries as denied", async () => {
    const check = createJiraPermissionClient({
      fetch: vi.fn(async () => jsonResponse({ permissions: {} })),
    });

    await expect(check(input)).resolves.toEqual({
      canAdministerProject: false,
      canBrowseProject: false,
    });
  });

  it.each([
    [404, "JIRA_PROJECT_NOT_FOUND"],
    [401, "JIRA_AUTHENTICATION_FAILED"],
    [429, "JIRA_RATE_LIMITED"],
    [500, "JIRA_REQUEST_FAILED"],
  ])("maps Jira status %i to %s", async (status, code) => {
    const check = createJiraPermissionClient({
      fetch: vi.fn(async () => jsonResponse({}, status)),
    });

    await expect(check(input)).rejects.toMatchObject({ code });
  });

  it("rejects malformed permission responses", async () => {
    const check = createJiraPermissionClient({
      fetch: vi.fn(async () => jsonResponse({ permissions: { BROWSE_PROJECTS: true } })),
    });

    await expect(check(input)).rejects.toMatchObject({ code: "INVALID_JIRA_RESPONSE" });
  });
});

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
  siteUrl: "https://conforge-test.atlassian.net",
};

const servers: Array<ReturnType<typeof buildServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => server.close()));
});

function createServer(checkProjectPermissions: CheckProjectPermissions) {
  const listProjectVersions = vi.fn(async () => ({ versions: [] }));
  const loadReleaseAssessment = vi.fn();
  const server = buildServer({
    checkProjectPermissions,
    forgeAuthentication: {
      registerInstallation: vi.fn(async () => ({ id: "installation-record-1" })),
      verifyForgeInvocation: vi.fn(async () => forgeContext),
    },
    listProjectVersions,
    loadReleaseAssessment,
    logger: false,
    readinessProbe: async () => undefined,
    releaseTimeline: unusedReleaseTimeline,
    rovoAssessmentAction: unusedRovoAssessmentAction,
  });
  servers.push(server);

  return { listProjectVersions, loadReleaseAssessment, server };
}

const headers = { authorization: "Bearer valid-fit", "x-forge-oauth-user": "jira-user-token" };

describe("project permission enforcement", () => {
  it.each(["/api/projects/PAY/versions", "/api/projects/PAY/versions/10001/assessment"])(
    "denies %s without Browse Projects before loading Jira evidence",
    async (url) => {
      const { listProjectVersions, loadReleaseAssessment, server } = createServer(
        vi.fn(async () => ({ canAdministerProject: false, canBrowseProject: false })),
      );

      const response = await server.inject({ headers, method: "GET", url });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        error: {
          code: "JIRA_PERMISSION_DENIED",
          message: "You do not have permission to browse this Jira project",
        },
      });
      expect(listProjectVersions).not.toHaveBeenCalled();
      expect(loadReleaseAssessment).not.toHaveBeenCalled();
    },
  );

  it("checks permissions for the requested project with the caller's token", async () => {
    const check = vi.fn<CheckProjectPermissions>(async () => ({
      canAdministerProject: false,
      canBrowseProject: true,
    }));
    const { server } = createServer(check);

    const response = await server.inject({
      headers,
      method: "GET",
      url: "/api/projects/PAY/versions",
    });

    expect(response.statusCode).toBe(200);
    expect(check).toHaveBeenCalledWith({
      apiBaseUrl: forgeContext.apiBaseUrl,
      projectKey: "PAY",
      userToken: "jira-user-token",
    });
  });
});
