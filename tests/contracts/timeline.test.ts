import { describe, expect, it } from "vitest";

import {
  areaTagSchema,
  recordDecisionRequestSchema,
  releaseEventSchema,
  releaseTimelineSchema,
} from "../../packages/contracts/src/index.js";

describe("timeline contracts", () => {
  it("accepts a decision request with optimistic concurrency fields", () => {
    const result = recordDecisionRequestSchema.parse({
      acknowledgedRisk: true,
      decision: "SHIP",
      expectedAssessmentStatus: "NEEDS_REVIEW",
      expectedRevision: 2,
      projectKey: "PAY",
      reason: "All required evidence has been verified.",
      requestId: "9b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70",
      versionId: "10001",
    });

    expect(result.expectedRevision).toBe(2);
  });

  it("discriminates outcome events", () => {
    const result = releaseEventSchema.parse({
      areaTags: ["conforge-area-card-issuance"],
      author: { accountId: "account-123", displayName: "Release Lead" },
      createdAt: "2026-11-29T12:00:00Z",
      eventType: "OUTCOME",
      id: "409a8a9b-49f3-4823-bcd8-d808ccdbf56f",
      lesson: "Verify the provider balance after card creation.",
      observation: "The production provider omitted the initial balance.",
      outcome: "ISSUES_OBSERVED",
      requestId: "9b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70",
      revision: 3,
      shipDecisionEventId: "f14ad56d-a4c3-4681-b5aa-689e792de222",
    });

    expect(result.eventType).toBe("OUTCOME");
  });

  it("only accepts normalized Conforge area tags", () => {
    expect(areaTagSchema.safeParse("conforge-area-card-issuance").success).toBe(true);
    expect(areaTagSchema.safeParse("conforge-area-Card Issuance").success).toBe(false);
  });

  it("rejects timelines whose revisions are out of order", () => {
    const result = releaseTimelineSchema.safeParse({
      events: [
        {
          acknowledgedRisk: false,
          assessmentCheckedAt: "2026-11-29T11:59:00Z",
          assessmentStatus: "READY",
          author: { accountId: "account-123" },
          createdAt: "2026-11-29T12:00:00Z",
          decision: "SHIP",
          eventType: "DECISION",
          id: "f14ad56d-a4c3-4681-b5aa-689e792de222",
          reason: "All release evidence is complete.",
          requestId: "9b9ea89e-2d42-4e44-a4c4-3fb8ac5ccf70",
          revision: 2,
        },
      ],
      permissions: { canRecordDecision: true, canRecordOutcome: false },
      projectId: "10000",
      revision: 2,
      versionId: "10001",
    });

    expect(result.success).toBe(false);
  });
});
