import { afterEach, describe, expect, it, vi } from "vitest";

import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline, unusedRovoAssessmentAction } from "../support/stubs.js";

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

describe("Forge authenticated routes", () => {
  it("rejects a request without a FIT", async () => {
    const server = buildServer({
      checkProjectPermissions: vi.fn(async () => ({
        canAdministerProject: true,
        canBrowseProject: true,
      })),
      forgeAuthentication: {
        registerInstallation: vi.fn(),
        verifyForgeInvocation: vi.fn(),
      },
      listProjectVersions: vi.fn(),
      loadReleaseAssessment: vi.fn(),
      logger: false,
      readinessProbe: async () => undefined,
      releaseTimeline: unusedReleaseTimeline,
      rovoAssessmentAction: unusedRovoAssessmentAction,
    });
    servers.push(server);

    const response = await server.inject({ method: "GET", url: "/api/session" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: "FORGE_AUTH_REQUIRED", message: "Forge authentication is required" },
    });
  });

  it("does not expose token verification failures", async () => {
    const server = buildServer({
      checkProjectPermissions: vi.fn(async () => ({
        canAdministerProject: true,
        canBrowseProject: true,
      })),
      forgeAuthentication: {
        registerInstallation: vi.fn(),
        verifyForgeInvocation: vi.fn(async () => {
          throw new Error("JWT signature verification failed for key secret-key-id");
        }),
      },
      listProjectVersions: vi.fn(),
      loadReleaseAssessment: vi.fn(),
      logger: false,
      readinessProbe: async () => undefined,
      releaseTimeline: unusedReleaseTimeline,
      rovoAssessmentAction: unusedRovoAssessmentAction,
    });
    servers.push(server);

    const response = await server.inject({
      headers: { authorization: "Bearer forged-token" },
      method: "GET",
      url: "/api/session",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: "INVALID_FORGE_INVOCATION", message: "Forge authentication failed" },
    });
    expect(response.body).not.toContain("secret-key-id");
  });

  it("registers the installation and returns an authenticated session", async () => {
    const registerInstallation = vi.fn(async () => ({ id: "installation-record-1" }));
    const verifyForgeInvocation = vi.fn(async () => forgeContext);
    const server = buildServer({
      checkProjectPermissions: vi.fn(async () => ({
        canAdministerProject: true,
        canBrowseProject: true,
      })),
      forgeAuthentication: { registerInstallation, verifyForgeInvocation },
      listProjectVersions: vi.fn(),
      loadReleaseAssessment: vi.fn(),
      logger: false,
      readinessProbe: async () => undefined,
      releaseTimeline: unusedReleaseTimeline,
      rovoAssessmentAction: unusedRovoAssessmentAction,
    });
    servers.push(server);

    const response = await server.inject({
      headers: {
        authorization: "Bearer valid-fit",
        "x-forge-oauth-user": "opaque-user-token",
      },
      method: "GET",
      url: "/api/session",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      cloudId: "cloud-1",
      environmentType: "DEVELOPMENT",
      status: "authenticated",
    });
    expect(verifyForgeInvocation).toHaveBeenCalledWith("valid-fit");
    expect(registerInstallation).toHaveBeenCalledWith({
      cloudId: "cloud-1",
      forgeInstallationId: forgeContext.installationId,
    });
  });

  it("reports installation persistence failures as server errors", async () => {
    const server = buildServer({
      checkProjectPermissions: vi.fn(async () => ({
        canAdministerProject: true,
        canBrowseProject: true,
      })),
      forgeAuthentication: {
        registerInstallation: vi.fn(async () => {
          throw new Error("database unavailable with secret details");
        }),
        verifyForgeInvocation: vi.fn(async () => forgeContext),
      },
      listProjectVersions: vi.fn(),
      loadReleaseAssessment: vi.fn(),
      logger: false,
      readinessProbe: async () => undefined,
      releaseTimeline: unusedReleaseTimeline,
      rovoAssessmentAction: unusedRovoAssessmentAction,
    });
    servers.push(server);

    const response = await server.inject({
      headers: { authorization: "Bearer valid-fit" },
      method: "GET",
      url: "/api/session",
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: { code: "INTERNAL_SERVER_ERROR", message: "Unexpected server error" },
    });
    expect(response.body).not.toContain("secret details");
  });
});
