import { describe, expect, it, vi } from "vitest";

import type { CheckProjectPermissions } from "../../apps/api/src/jira/permissions.js";
import type { ListProjectVersions } from "../../apps/api/src/jira/versions.js";
import type { ReleaseTimelineService } from "../../apps/api/src/release-events/service.js";
import { createRovoHistoryAction } from "../../apps/api/src/rovo/release-history-action.js";
import type { UserForgeContext } from "../../apps/api/src/routes/guards.js";

const context: UserForgeContext = {
  accountId: "viewer-1",
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  appId: "ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111",
  cloudId: "cloud-1",
  environmentId:
    "ari:cloud:ecosystem::environment/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666",
  environmentType: "DEVELOPMENT",
  installationId: "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
  installationRecordId: "installation-record-1",
  moduleKey: "get-release-history",
  siteUrl: "https://conforge-test.atlassian.net",
  userToken: "user-token",
};

function setup(canBrowseProject = true) {
  const getTimeline = vi.fn<ReleaseTimelineService["getTimeline"]>(async () => ({
    events: [
      {
        acknowledgedRisk: false,
        assessmentCheckedAt: "2026-12-01T10:00:00.000Z",
        assessmentStatus: "BLOCKED",
        author: { accountId: "lead-1", displayName: "Release Lead" },
        createdAt: "2026-12-01T10:00:01.000Z",
        decision: "HOLD",
        eventType: "DECISION",
        id: "409a8a9b-49f3-4823-bcd8-d808ccdbf56f",
        reason: "PLAT-7 is open.",
        requestId: "9b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70",
        revision: 1,
      },
      {
        areaTags: ["conforge-area-card-issuance"],
        author: { accountId: "lead-2" },
        createdAt: "2026-12-05T10:00:00.000Z",
        eventType: "OUTCOME",
        id: "509a8a9b-49f3-4823-bcd8-d808ccdbf56f",
        lesson: "Verify the balance after creation.",
        observation: "Balance missing in production.",
        outcome: "ISSUES_OBSERVED",
        requestId: "8b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70",
        revision: 2,
        shipDecisionEventId: "409a8a9b-49f3-4823-bcd8-d808ccdbf56f",
      },
    ],
    permissions: { canRecordDecision: false, canRecordOutcome: false },
    projectId: "10000",
    revision: 2,
    versionId: "10001",
  }));
  const action = createRovoHistoryAction({
    checkProjectPermissions: vi.fn<CheckProjectPermissions>(async () => ({
      canAdministerProject: false,
      canBrowseProject,
    })),
    listProjectVersions: vi.fn<ListProjectVersions>(),
    releaseTimeline: { getTimeline },
    resolveSiteUrl: vi.fn(),
  });

  return { action, getTimeline };
}

describe("getReleaseHistory Rovo action", () => {
  it("returns ordered decisions and outcomes without account IDs", async () => {
    const { action, getTimeline } = setup();

    const result = await action(context, { projectKey: "PAY", versionId: "10001" });

    expect(getTimeline).toHaveBeenCalledWith(
      expect.objectContaining({
        canAdministerProject: false,
        installationRecordId: "installation-record-1",
      }),
      { projectKey: "PAY", versionId: "10001" },
    );
    expect(result).toMatchObject({
      events: [
        { author: "Release Lead", decision: "HOLD", type: "DECISION" },
        { author: "A project administrator", outcome: "ISSUES_OBSERVED", type: "OUTCOME" },
      ],
      ok: true,
      timelineComplete: true,
    });
    expect(JSON.stringify(result)).not.toMatch(/lead-1|lead-2/);
  });

  it("returns a safe error without history when the caller cannot browse the project", async () => {
    const { action, getTimeline } = setup(false);

    await expect(action(context, { projectKey: "PAY", versionId: "10001" })).resolves.toMatchObject(
      {
        error: { code: "JIRA_PERMISSION_DENIED" },
        ok: false,
      },
    );
    expect(getTimeline).not.toHaveBeenCalled();
  });
});
