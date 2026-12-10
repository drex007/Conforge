import { afterEach, describe, expect, it, vi } from "vitest";

import { AppError } from "../../apps/api/src/errors/app-error.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline, unusedRovoAssessmentAction } from "../support/stubs.js";
import { apiErrorResponseSchema } from "../../packages/contracts/src/index.js";

const servers: Array<ReturnType<typeof buildServer>> = [];

function createTestServer(readinessProbe: () => Promise<void> = async () => undefined) {
  const server = buildServer({
    checkProjectPermissions: vi.fn(async () => ({
      canAdministerProject: true,
      canBrowseProject: true,
    })),
    forgeAuthentication: {
      registerInstallation: async () => ({ id: "installation-record-1" }),
      verifyForgeInvocation: async () => {
        throw new Error("Forge authentication is not expected in health route tests");
      },
    },
    listProjectVersions: async () => ({ versions: [] }),
    loadReleaseAssessment: async () => {
      throw new Error("Assessment loading is not expected in server tests");
    },
    logger: false,
    readinessProbe,
    releaseTimeline: unusedReleaseTimeline,
    rovoAssessmentAction: unusedRovoAssessmentAction,
  });
  servers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => server.close()));
});

describe("API server", () => {
  it("reports process health without requiring PostgreSQL", async () => {
    const server = createTestServer(async () => {
      throw new Error("The health route must not call readiness dependencies");
    });

    const response = await server.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ service: "conforge-api", status: "ok" });
  });

  it("reports ready when PostgreSQL is reachable", async () => {
    const server = createTestServer();

    const response = await server.inject({ method: "GET", url: "/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ checks: { database: "up" }, status: "ready" });
  });

  it("reports unavailable without leaking a database error", async () => {
    const server = createTestServer(async () => {
      throw new Error("password authentication failed for secret-user");
    });

    const response = await server.inject({ method: "GET", url: "/ready" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      checks: { database: "down" },
      status: "not_ready",
    });
    expect(response.body).not.toContain("secret-user");
  });

  it("returns the structured not-found response", async () => {
    const server = createTestServer();

    const response = await server.inject({ method: "GET", url: "/missing" });

    expect(response.statusCode).toBe(404);
    expect(apiErrorResponseSchema.parse(response.json())).toEqual({
      error: { code: "NOT_FOUND", message: "Route not found" },
    });
  });

  it("exposes deliberate application errors", async () => {
    const server = createTestServer();
    server.get("/expected-error", async () => {
      throw new AppError("RELEASE_NOT_FOUND", "Release not found", 404);
    });

    const response = await server.inject({ method: "GET", url: "/expected-error" });

    expect(response.statusCode).toBe(404);
    expect(apiErrorResponseSchema.parse(response.json())).toEqual({
      error: { code: "RELEASE_NOT_FOUND", message: "Release not found" },
    });
  });

  it("does not expose unexpected error details", async () => {
    const server = createTestServer();
    server.get("/unexpected-error", async () => {
      throw new Error("database password is extremely-secret");
    });

    const response = await server.inject({ method: "GET", url: "/unexpected-error" });

    expect(response.statusCode).toBe(500);
    expect(apiErrorResponseSchema.parse(response.json())).toEqual({
      error: { code: "INTERNAL_SERVER_ERROR", message: "Unexpected server error" },
    });
    expect(response.body).not.toContain("extremely-secret");
  });
});
