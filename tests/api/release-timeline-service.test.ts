import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { LoadReleaseAssessment } from "../../apps/api/src/assessment/service.js";
import type {
  JiraReleaseWorkItem,
  LoadJiraReleaseVersion,
  LoadJiraReleaseWork,
} from "../../apps/api/src/jira/release-work.js";
import type { ProjectVersion } from "../../apps/api/src/jira/versions.js";
import {
  createReleaseTimelineService,
  type ReleaseCallerContext,
} from "../../apps/api/src/release-events/service.js";
import {
  releaseTimelineSchema,
  writeEventResponseSchema,
  type ReadinessStatus,
} from "../../packages/contracts/src/index.js";
import { createMemoryReleaseEventStore } from "../support/memory-release-event-store.js";

const caller: ReleaseCallerContext = {
  accountId: "lead-1",
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  canAdministerProject: true,
  cloudId: "cloud-1",
  installationRecordId: "installation-1",
  siteUrl: "https://conforge-test.atlassian.net",
  userToken: "user-token",
};

function issue(overrides: Partial<JiraReleaseWorkItem>): JiraReleaseWorkItem {
  return {
    assignee: null,
    hasIssueSecurity: false,
    id: "20001",
    key: "PAY-1",
    labels: [],
    links: [],
    statusCategoryKey: "done",
    statusCategoryName: "Done",
    ...overrides,
  };
}

function setup(options: { readiness?: ReadinessStatus; released?: boolean } = {}) {
  const state = {
    readiness: options.readiness ?? ("BLOCKED" as ReadinessStatus),
    released: options.released ?? false,
  };
  const release = (): ProjectVersion => ({
    archived: false,
    id: "10001",
    name: "Card Issuance 2.4",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: "2026-12-12",
    released: state.released,
  });
  const issues = [
    issue({ labels: ["conforge-area-card-issuance", "conforge-required"] }),
    issue({ hasIssueSecurity: true, id: "20002", key: "PAY-2", labels: ["conforge-area-secret"] }),
    issue({ id: "20003", key: "PAY-3", labels: ["conforge-area-payments", "frontend"] }),
  ];
  const loadJiraReleaseVersion = vi.fn<LoadJiraReleaseVersion>(async () => release());
  const loadJiraReleaseWork = vi.fn<LoadJiraReleaseWork>(async () => ({
    issues,
    release: release(),
  }));
  const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>(async () => ({
    checkedAt: "2026-12-01T10:00:00.000Z",
    coverage: [],
    findings: [],
    areaTags: [],
    historicalMatches: [],
    historyStatus: "AVAILABLE" as const,
    readiness: state.readiness,
    release: release(),
  }));
  const store = createMemoryReleaseEventStore();
  const service = createReleaseTimelineService({
    loadJiraReleaseVersion,
    loadJiraReleaseWork,
    loadReleaseAssessment,
    resolveUserNames: async () => new Map([["lead-1", "Release Lead"]]),
    store,
  });

  return { loadReleaseAssessment, service, state, store };
}

function decision(overrides: Record<string, unknown> = {}) {
  return {
    acknowledgedRisk: false,
    decision: "HOLD" as const,
    expectedAssessmentStatus: "BLOCKED" as const,
    expectedRevision: 0,
    projectKey: "PAY",
    reason: "PLAT-7 is still open.",
    requestId: randomUUID(),
    versionId: "10001",
    ...overrides,
  };
}

const target = { projectKey: "PAY", versionId: "10001" };

describe("release timeline service", () => {
  it("records a Hold then an acknowledged Ship without touching Jira release state", async () => {
    const { loadReleaseAssessment, service, state } = setup();

    const hold = await service.recordDecision(caller, decision());
    expect(writeEventResponseSchema.parse(hold)).toMatchObject({
      event: {
        acknowledgedRisk: false,
        assessmentStatus: "BLOCKED",
        author: { accountId: "lead-1", displayName: "Release Lead" },
        decision: "HOLD",
      },
      revision: 1,
    });

    state.readiness = "NEEDS_REVIEW";
    const ship = await service.recordDecision(
      caller,
      decision({
        acknowledgedRisk: true,
        decision: "SHIP",
        expectedAssessmentStatus: "NEEDS_REVIEW",
        expectedRevision: 1,
        reason: "Remaining PR is docs-only.",
      }),
    );
    expect(ship).toMatchObject({
      event: { acknowledgedRisk: true, assessmentStatus: "NEEDS_REVIEW", decision: "SHIP" },
      revision: 2,
    });
    expect(loadReleaseAssessment).toHaveBeenCalledTimes(2);

    const timeline = releaseTimelineSchema.parse(await service.getTimeline(caller, target));
    expect(timeline.events.map((event) => event.eventType)).toEqual(["DECISION", "DECISION"]);
    expect(timeline.permissions).toEqual({ canRecordDecision: true, canRecordOutcome: false });
  });

  it("requires acknowledgement to ship when the release is not ready", async () => {
    const { service, store } = setup({ readiness: "NEEDS_REVIEW" });

    await expect(
      service.recordDecision(
        caller,
        decision({ decision: "SHIP", expectedAssessmentStatus: "NEEDS_REVIEW" }),
      ),
    ).rejects.toMatchObject({
      code: "ACKNOWLEDGEMENT_REQUIRED",
      details: { acknowledgementRequired: true, assessmentStatus: "NEEDS_REVIEW" },
      statusCode: 409,
    });
    expect(store.events).toHaveLength(0);
  });

  it("does not store an acknowledgement for a ready Ship", async () => {
    const { service } = setup({ readiness: "READY" });

    const response = await service.recordDecision(
      caller,
      decision({ acknowledgedRisk: true, decision: "SHIP", expectedAssessmentStatus: "READY" }),
    );

    expect(response.event).toMatchObject({ acknowledgedRisk: false, assessmentStatus: "READY" });
  });

  it("asks the lead to confirm again when the assessment changed after the form opened", async () => {
    const { service } = setup({ readiness: "BLOCKED" });

    await expect(
      service.recordDecision(
        caller,
        decision({ decision: "SHIP", expectedAssessmentStatus: "READY" }),
      ),
    ).rejects.toMatchObject({
      code: "ASSESSMENT_CHANGED",
      details: { acknowledgementRequired: true, assessmentStatus: "BLOCKED" },
    });
  });

  it("returns the original event for an identical retry and rejects reused request IDs", async () => {
    const { service, store } = setup();
    const request = decision();

    const first = await service.recordDecision(caller, request);
    const retry = await service.recordDecision(caller, request);

    expect(retry.event.id).toBe(first.event.id);
    expect(store.events).toHaveLength(1);
    await expect(
      service.recordDecision(caller, { ...request, reason: "Different reason" }),
    ).rejects.toMatchObject({ code: "REQUEST_ID_REUSED", statusCode: 409 });
  });

  it("returns a conflict with the current revision for a stale write", async () => {
    const { service } = setup();
    await service.recordDecision(caller, decision());

    await expect(service.recordDecision(caller, decision())).rejects.toMatchObject({
      code: "REVISION_CONFLICT",
      details: { currentRevision: 1 },
      statusCode: 409,
    });
  });

  it("requires a signed-in author", async () => {
    const { service } = setup();

    await expect(
      service.recordDecision({ ...caller, accountId: undefined }, decision()),
    ).rejects.toMatchObject({ code: "FORGE_USER_AUTH_REQUIRED" });
  });

  describe("outcomes", () => {
    async function shipped(options: { released?: boolean } = {}) {
      const context = setup({ readiness: "READY", released: options.released ?? true });
      const ship = await context.service.recordDecision(
        caller,
        decision({ decision: "SHIP", expectedAssessmentStatus: "READY" }),
      );

      return { ...context, shipId: ship.event.id };
    }

    function outcome(shipDecisionEventId: string, overrides: Record<string, unknown> = {}) {
      return {
        expectedRevision: 1,
        lesson: "Verify the balance with a background provider call after creation.",
        observation: "The provider omitted the card balance even though sandbox returned it.",
        outcome: "ISSUES_OBSERVED" as const,
        projectKey: "PAY",
        requestId: randomUUID(),
        shipDecisionEventId,
        versionId: "10001",
        ...overrides,
      };
    }

    it("records the outcome with project-visible area tags and completes the timeline", async () => {
      const { service, shipId, store } = await shipped();

      expect((await service.getTimeline(caller, target)).permissions.canRecordOutcome).toBe(true);
      await expect(service.previewOutcome(caller, target)).resolves.toEqual({
        areaTags: ["conforge-area-card-issuance", "conforge-area-payments"],
        released: true,
      });

      const response = await service.recordOutcome(caller, outcome(shipId));

      expect(writeEventResponseSchema.parse(response).event).toMatchObject({
        areaTags: ["conforge-area-card-issuance", "conforge-area-payments"],
        eventType: "OUTCOME",
        outcome: "ISSUES_OBSERVED",
        shipDecisionEventId: shipId,
      });
      expect(store.events[1]?.payload).toMatchObject({ versionName: "Card Issuance 2.4" });
      expect(JSON.stringify(store.events)).not.toContain("conforge-area-secret");
      expect((await service.getTimeline(caller, target)).permissions).toEqual({
        canRecordDecision: false,
        canRecordOutcome: false,
      });
      await expect(
        service.recordDecision(caller, decision({ expectedRevision: 2 })),
      ).rejects.toMatchObject({ code: "TIMELINE_COMPLETE" });
      await expect(
        service.recordOutcome(caller, outcome(shipId, { expectedRevision: 2 })),
      ).rejects.toMatchObject({ code: "TIMELINE_COMPLETE" });
    });

    it("requires Jira to mark the version as released", async () => {
      const { service, shipId } = await shipped({ released: false });

      expect((await service.getTimeline(caller, target)).permissions.canRecordOutcome).toBe(false);
      await expect(service.recordOutcome(caller, outcome(shipId))).rejects.toMatchObject({
        code: "RELEASE_NOT_RELEASED",
      });
    });

    it("requires the latest decision to be the referenced Ship", async () => {
      const { service, shipId, state } = await shipped();
      state.readiness = "BLOCKED";
      await service.recordDecision(caller, decision({ expectedRevision: 1 }));

      await expect(
        service.recordOutcome(caller, outcome(shipId, { expectedRevision: 2 })),
      ).rejects.toMatchObject({ code: "SHIP_DECISION_REQUIRED" });
    });

    it("rejects an outcome that references an older Ship decision", async () => {
      const { service, shipId } = await shipped();
      await service.recordDecision(
        caller,
        decision({
          decision: "SHIP",
          expectedAssessmentStatus: "READY",
          expectedRevision: 1,
        }),
      );

      await expect(
        service.recordOutcome(caller, outcome(shipId, { expectedRevision: 2 })),
      ).rejects.toMatchObject({ code: "SHIP_DECISION_CHANGED" });
    });

    it("cannot be recorded without any Ship decision", async () => {
      const { service } = setup({ released: true });

      await expect(service.recordOutcome(caller, outcome(randomUUID()))).rejects.toMatchObject({
        code: "SHIP_DECISION_REQUIRED",
      });
    });

    it("lets read-only viewers see the timeline without write permissions", async () => {
      const { service } = await shipped();

      const timeline = await service.getTimeline(
        { ...caller, canAdministerProject: false },
        target,
      );
      expect(timeline.permissions).toEqual({ canRecordDecision: false, canRecordOutcome: false });
    });
  });
});
