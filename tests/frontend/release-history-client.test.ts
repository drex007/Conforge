import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ invokeRemote: vi.fn() }));

vi.mock("@forge/bridge", () => ({ invokeRemote: bridge.invokeRemote }));

import {
  ConforgeApiError,
  loadReleaseTimeline,
  recordDecision,
} from "../../apps/frontend/src/forge/release-history.js";

const requestId = "9b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70";
const decisionRequest = {
  acknowledgedRisk: false,
  decision: "HOLD" as const,
  expectedAssessmentStatus: "BLOCKED" as const,
  expectedRevision: 0,
  projectKey: "PAY",
  reason: "Blocked by PLAT-7",
  requestId,
  versionId: "10001",
};

describe("release history client", () => {
  beforeEach(() => {
    bridge.invokeRemote.mockReset();
  });

  it("loads and validates the timeline for the selected version", async () => {
    bridge.invokeRemote.mockResolvedValue({
      body: {
        events: [],
        permissions: { canRecordDecision: true, canRecordOutcome: false },
        projectId: "10000",
        revision: 0,
        versionId: "10001",
      },
      headers: {},
      status: 200,
    });

    await expect(loadReleaseTimeline("PAY", "10001")).resolves.toMatchObject({ revision: 0 });
    expect(bridge.invokeRemote).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/projects/PAY/versions/10001/timeline",
    });
  });

  it("rejects a timeline for a different version", async () => {
    bridge.invokeRemote.mockResolvedValue({
      body: {
        events: [],
        permissions: { canRecordDecision: false, canRecordOutcome: false },
        projectId: "10000",
        revision: 0,
        versionId: "99999",
      },
      headers: {},
      status: 200,
    });

    await expect(loadReleaseTimeline("PAY", "10001")).rejects.toThrow("invalid release timeline");
  });

  it("posts a decision and validates the written event", async () => {
    bridge.invokeRemote.mockResolvedValue({
      body: {
        event: {
          acknowledgedRisk: false,
          assessmentCheckedAt: "2026-12-01T10:00:00.000Z",
          assessmentStatus: "BLOCKED",
          author: { accountId: "lead-1" },
          createdAt: "2026-12-01T10:00:01.000Z",
          decision: "HOLD",
          eventType: "DECISION",
          id: "409a8a9b-49f3-4823-bcd8-d808ccdbf56f",
          reason: "Blocked by PLAT-7",
          requestId,
          revision: 1,
        },
        revision: 1,
      },
      headers: {},
      status: 201,
    });

    await expect(recordDecision(decisionRequest)).resolves.toMatchObject({ revision: 1 });
    expect(bridge.invokeRemote).toHaveBeenCalledWith({
      body: decisionRequest,
      headers: { "content-type": "application/json" },
      method: "POST",
      path: "/api/projects/PAY/versions/10001/decisions",
    });
  });

  it("surfaces conflict codes and details", async () => {
    bridge.invokeRemote.mockResolvedValue({
      body: {
        error: {
          code: "REVISION_CONFLICT",
          details: { currentRevision: 2 },
          message: "The release timeline changed.",
        },
      },
      headers: {},
      status: 409,
    });

    const error = await recordDecision(decisionRequest).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConforgeApiError);
    expect(error).toMatchObject({
      code: "REVISION_CONFLICT",
      details: { currentRevision: 2 },
      message: "The release timeline changed.",
      retryable: false,
      status: 409,
    });
  });

  it("keeps server failures generic and retryable", async () => {
    bridge.invokeRemote.mockResolvedValue({
      body: { error: { code: "JIRA_UNAVAILABLE", message: "internal detail" } },
      headers: {},
      status: 503,
    });

    await expect(loadReleaseTimeline("PAY", "10001")).rejects.toMatchObject({
      message: "Jira is temporarily unavailable. Please try again.",
      retryable: true,
    });
  });
});
