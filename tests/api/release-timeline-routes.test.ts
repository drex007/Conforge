import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import type { CheckProjectPermissions } from "../../apps/api/src/jira/permissions.js";
import type { ReleaseTimelineService } from "../../apps/api/src/release-events/service.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedRovoAssessmentAction } from "../support/stubs.js";
import { AppError } from "../../apps/api/src/errors/app-error.js";
import { apiErrorResponseSchema } from "../../packages/contracts/src/index.js";

const forgeContext: ForgeInvocationContext = {
  accountId: "lead-1",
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

function createServer(
  permissions: { canAdministerProject: boolean; canBrowseProject: boolean },
  timeline: Partial<ReleaseTimelineService> = {},
) {
  const service: ReleaseTimelineService = {
    getTimeline: vi.fn(async () => ({
      events: [],
      permissions: { canRecordDecision: false, canRecordOutcome: false },
      projectId: "10000",
      revision: 0,
      versionId: "10001",
    })),
    previewOutcome: vi.fn(async () => ({ areaTags: [], released: true })),
    recordDecision: vi.fn(),
    recordOutcome: vi.fn(),
    ...timeline,
  };
  const checkProjectPermissions = vi.fn<CheckProjectPermissions>(async () => permissions);
  const server = buildServer({
    checkProjectPermissions,
    forgeAuthentication: {
      registerInstallation: vi.fn(async () => ({ id: "installation-record-1" })),
      verifyForgeInvocation: vi.fn(async () => forgeContext),
    },
    listProjectVersions: vi.fn(),
    loadReleaseAssessment: vi.fn(),
    logger: false,
    readinessProbe: async () => undefined,
    releaseTimeline: service,
    rovoAssessmentAction: unusedRovoAssessmentAction,
  });
  servers.push(server);

  return { server, service };
}

const headers = { authorization: "Bearer valid-fit", "x-forge-oauth-user": "user-token" };

function decisionBody(overrides: Record<string, unknown> = {}) {
  return {
    acknowledgedRisk: false,
    decision: "HOLD",
    expectedAssessmentStatus: "BLOCKED",
    expectedRevision: 0,
    projectKey: "PAY",
    reason: "Blocked by PLAT-7",
    requestId: randomUUID(),
    versionId: "10001",
    ...overrides,
  };
}

describe("release timeline routes", () => {
  it("serves the timeline to project viewers with the trusted caller context", async () => {
    const { server, service } = createServer({
      canAdministerProject: false,
      canBrowseProject: true,
    });

    const response = await server.inject({
      headers,
      method: "GET",
      url: "/api/projects/PAY/versions/10001/timeline",
    });

    expect(response.statusCode).toBe(200);
    expect(service.getTimeline).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "lead-1",
        canAdministerProject: false,
        installationRecordId: "installation-record-1",
        userToken: "user-token",
      }),
      { projectKey: "PAY", versionId: "10001" },
    );
  });

  it.each([
    ["POST", "/api/projects/PAY/versions/10001/decisions", decisionBody()],
    [
      "POST",
      "/api/projects/PAY/versions/10001/outcomes",
      {
        expectedRevision: 1,
        lesson: "Lesson",
        observation: "Observation",
        outcome: "SUCCEEDED",
        projectKey: "PAY",
        requestId: randomUUID(),
        shipDecisionEventId: randomUUID(),
        versionId: "10001",
      },
    ],
    ["GET", "/api/projects/PAY/versions/10001/outcome-preview", undefined],
  ] as const)("denies %s %s to viewers without Administer Projects", async (method, url, body) => {
    const { server, service } = createServer({
      canAdministerProject: false,
      canBrowseProject: true,
    });

    const response = await server.inject({
      headers,
      method,
      url,
      ...(body ? { payload: body } : {}),
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "PROJECT_ADMIN_REQUIRED" } });
    expect(service.recordDecision).not.toHaveBeenCalled();
    expect(service.recordOutcome).not.toHaveBeenCalled();
    expect(service.previewOutcome).not.toHaveBeenCalled();
  });

  it("denies the timeline to users who cannot browse the project", async () => {
    const { server, service } = createServer({
      canAdministerProject: false,
      canBrowseProject: false,
    });

    const response = await server.inject({
      headers,
      method: "GET",
      url: "/api/projects/PAY/versions/10001/timeline",
    });

    expect(response.statusCode).toBe(403);
    expect(service.getTimeline).not.toHaveBeenCalled();
  });

  it("records a decision for an administrator and returns 201", async () => {
    const recordDecision = vi.fn<ReleaseTimelineService["recordDecision"]>(async () => ({
      event: {
        acknowledgedRisk: false,
        assessmentCheckedAt: "2026-12-01T10:00:00.000Z",
        assessmentStatus: "BLOCKED",
        author: { accountId: "lead-1" },
        createdAt: "2026-12-01T10:00:01.000Z",
        decision: "HOLD",
        eventType: "DECISION",
        id: randomUUID(),
        reason: "Blocked by PLAT-7",
        requestId: randomUUID(),
        revision: 1,
      },
      revision: 1,
    }));
    const { server } = createServer(
      { canAdministerProject: true, canBrowseProject: true },
      { recordDecision },
    );
    const body = decisionBody();

    const response = await server.inject({
      headers,
      method: "POST",
      payload: body,
      url: "/api/projects/PAY/versions/10001/decisions",
    });

    expect(response.statusCode).toBe(201);
    expect(recordDecision).toHaveBeenCalledWith(
      expect.objectContaining({ canAdministerProject: true }),
      body,
    );
  });

  it("rejects a body that targets a different release than the route", async () => {
    const { server, service } = createServer({
      canAdministerProject: true,
      canBrowseProject: true,
    });

    const response = await server.inject({
      headers,
      method: "POST",
      payload: decisionBody({ versionId: "99999" }),
      url: "/api/projects/PAY/versions/10001/decisions",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "INVALID_RELEASE_RECORD" } });
    expect(service.recordDecision).not.toHaveBeenCalled();
  });

  it("rejects invalid decision bodies", async () => {
    const { server } = createServer({ canAdministerProject: true, canBrowseProject: true });

    const response = await server.inject({
      headers,
      method: "POST",
      payload: decisionBody({ decision: "MAYBE", reason: "" }),
      url: "/api/projects/PAY/versions/10001/decisions",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        details: { fields: "decision,reason" },
        message: "The release record is invalid",
      },
    });
  });

  it("returns conflict details in the shared error contract", async () => {
    const { server } = createServer(
      { canAdministerProject: true, canBrowseProject: true },
      {
        recordDecision: vi.fn(async () => {
          throw new AppError("REVISION_CONFLICT", "The release timeline changed.", 409, {
            currentRevision: 3,
          });
        }),
      },
    );

    const response = await server.inject({
      headers,
      method: "POST",
      payload: decisionBody(),
      url: "/api/projects/PAY/versions/10001/decisions",
    });

    expect(response.statusCode).toBe(409);
    expect(apiErrorResponseSchema.parse(response.json()).error.details).toEqual({
      currentRevision: 3,
    });
  });
});
