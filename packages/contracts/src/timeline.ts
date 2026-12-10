import { z } from "zod";

import {
  areaTagsSchema,
  dateTimeSchema,
  eventAuthorSchema,
  eventIdSchema,
  projectIdSchema,
  projectKeySchema,
  requestIdSchema,
  readinessStatusSchema,
  revisionSchema,
  versionIdSchema,
} from "./common.js";

export const decisionChoiceSchema = z.enum(["SHIP", "HOLD"]);
export const outcomeStatusSchema = z.enum(["SUCCEEDED", "ISSUES_OBSERVED", "ROLLED_BACK"]);
export const assessmentStatusSnapshotSchema = readinessStatusSchema;

const noteSchema = z.string().trim().min(1).max(4_000);

export const recordDecisionRequestSchema = z
  .object({
    acknowledgedRisk: z.boolean(),
    decision: decisionChoiceSchema,
    /** The readiness status the lead reviewed when the decision form was opened. */
    expectedAssessmentStatus: readinessStatusSchema,
    expectedRevision: revisionSchema,
    projectKey: projectKeySchema,
    reason: noteSchema,
    requestId: requestIdSchema,
    versionId: versionIdSchema,
  })
  .strict();

export const recordOutcomeRequestSchema = z
  .object({
    expectedRevision: revisionSchema,
    lesson: noteSchema,
    observation: noteSchema,
    outcome: outcomeStatusSchema,
    projectKey: projectKeySchema,
    requestId: requestIdSchema,
    shipDecisionEventId: eventIdSchema,
    versionId: versionIdSchema,
  })
  .strict();

const baseEventSchema = z
  .object({
    author: eventAuthorSchema,
    createdAt: dateTimeSchema,
    id: eventIdSchema,
    requestId: requestIdSchema,
    revision: revisionSchema.positive(),
  })
  .strict();

export const decisionEventSchema = baseEventSchema.extend({
  acknowledgedRisk: z.boolean(),
  assessmentCheckedAt: dateTimeSchema,
  assessmentStatus: assessmentStatusSnapshotSchema,
  decision: decisionChoiceSchema,
  eventType: z.literal("DECISION"),
  reason: noteSchema,
});

export const outcomeEventSchema = baseEventSchema.extend({
  areaTags: areaTagsSchema,
  eventType: z.literal("OUTCOME"),
  lesson: noteSchema,
  observation: noteSchema,
  outcome: outcomeStatusSchema,
  shipDecisionEventId: eventIdSchema,
});

export const releaseEventSchema = z.discriminatedUnion("eventType", [
  decisionEventSchema,
  outcomeEventSchema,
]);

export const timelinePermissionsSchema = z
  .object({
    canRecordDecision: z.boolean(),
    canRecordOutcome: z.boolean(),
  })
  .strict();

export const releaseTimelineSchema = z
  .object({
    events: z.array(releaseEventSchema),
    permissions: timelinePermissionsSchema,
    projectId: projectIdSchema,
    revision: revisionSchema,
    versionId: versionIdSchema,
  })
  .strict()
  .superRefine((timeline, context) => {
    for (const [index, event] of timeline.events.entries()) {
      if (event.revision !== index + 1) {
        context.addIssue({
          code: "custom",
          message: "Timeline events must be ordered by sequential revision",
          path: ["events", index, "revision"],
        });
      }
    }

    if (timeline.revision !== timeline.events.length) {
      context.addIssue({
        code: "custom",
        message: "Timeline revision must match the latest event revision",
        path: ["revision"],
      });
    }
  });

export const writeEventResponseSchema = z
  .object({
    event: releaseEventSchema,
    revision: revisionSchema.positive(),
  })
  .strict()
  .superRefine((response, context) => {
    if (response.event.revision !== response.revision) {
      context.addIssue({
        code: "custom",
        message: "Response revision must match the written event revision",
        path: ["revision"],
      });
    }
  });

export const outcomePreviewSchema = z
  .object({
    areaTags: areaTagsSchema,
    released: z.boolean(),
  })
  .strict();

export const getReleaseTimelineRequestSchema = z
  .object({
    projectKey: projectKeySchema,
    versionId: versionIdSchema,
  })
  .strict();

export type DecisionChoice = z.infer<typeof decisionChoiceSchema>;
export type OutcomeStatus = z.infer<typeof outcomeStatusSchema>;
export type RecordDecisionRequest = z.infer<typeof recordDecisionRequestSchema>;
export type RecordOutcomeRequest = z.infer<typeof recordOutcomeRequestSchema>;
export type GetReleaseTimelineRequest = z.infer<typeof getReleaseTimelineRequestSchema>;
export type DecisionEvent = z.infer<typeof decisionEventSchema>;
export type OutcomeEvent = z.infer<typeof outcomeEventSchema>;
export type ReleaseEvent = z.infer<typeof releaseEventSchema>;
export type ReleaseTimeline = z.infer<typeof releaseTimelineSchema>;
export type WriteEventResponse = z.infer<typeof writeEventResponseSchema>;
export type OutcomePreview = z.infer<typeof outcomePreviewSchema>;
export type TimelinePermissions = z.infer<typeof timelinePermissionsSchema>;
