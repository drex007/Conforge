import { z } from "zod";

import {
  accountIdSchema,
  areaTagsSchema,
  dateTimeSchema,
  projectKeySchema,
  readinessStatusSchema,
  safeEvidenceUrlSchema,
  versionIdSchema,
} from "./common.js";
import { releaseVersionSchema } from "./releases.js";
import { decisionChoiceSchema, outcomeStatusSchema } from "./timeline.js";

export const findingSeveritySchema = z.enum(["BLOCKING", "REVIEW", "ADVISORY"]);
export const findingCategorySchema = z.enum([
  "RELEASE_WORK",
  "INCOMING_BLOCKER",
  "REQUIRED_VERIFICATION",
  "LINKED_PULL_REQUEST",
  "LINKED_DEPLOYMENT",
]);
export const coverageSourceSchema = z.enum([
  "JIRA_RELEASE_WORK",
  "JIRA_INCOMING_BLOCKERS",
  "JIRA_REQUIRED_VERIFICATION",
  "TEAMWORK_GRAPH_PULL_REQUESTS",
  "TEAMWORK_GRAPH_DEPLOYMENTS",
]);
export const coverageStatusSchema = z.enum(["COMPLETE", "INCOMPLETE", "UNAVAILABLE"]);
export const contactRoleSchema = z.enum(["REQUESTED_REVIEWER", "JIRA_ASSIGNEE"]);

export const evidenceLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(255),
    url: safeEvidenceUrlSchema,
  })
  .strict();

export const pointOfContactSchema = z
  .object({
    accountId: accountIdSchema.optional(),
    displayName: z.string().trim().min(1).max(255),
    role: contactRoleSchema,
  })
  .strict();

export const releaseFindingSchema = z
  .object({
    category: findingCategorySchema,
    contact: pointOfContactSchema.optional(),
    evidence: evidenceLinkSchema.optional(),
    id: z.string().trim().min(1).max(255),
    nextAction: z.string().trim().min(1).max(1_000),
    ruleId: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]*$/)
      .max(255),
    severity: findingSeveritySchema,
    summary: z.string().trim().min(1).max(1_000),
  })
  .strict();

export const sourceCoverageSchema = z
  .object({
    checkedItemCount: z.number().int().nonnegative(),
    source: coverageSourceSchema,
    status: coverageStatusSchema,
    summary: z.string().trim().min(1).max(1_000),
  })
  .strict();

export const historicalMatchSchema = z
  .object({
    decision: decisionChoiceSchema,
    lesson: z.string().trim().min(1).max(4_000),
    observation: z.string().trim().min(1).max(4_000),
    originalReviewUrl: safeEvidenceUrlSchema,
    outcome: outcomeStatusSchema,
    sharedAreaTags: areaTagsSchema.refine((tags) => tags.length > 0, {
      message: "A historical match requires at least one shared area tag",
    }),
    versionId: versionIdSchema,
    versionName: z.string().trim().min(1).max(255),
  })
  .strict();

export const getReleaseAssessmentRequestSchema = z
  .object({
    projectKey: projectKeySchema,
    versionId: versionIdSchema,
  })
  .strict();

export const historyStatusSchema = z.enum(["AVAILABLE", "UNAVAILABLE"]);

export const releaseAssessmentSchema = z
  .object({
    /** `conforge-area-*` labels on release issues visible to the viewer. */
    areaTags: areaTagsSchema,
    checkedAt: dateTimeSchema,
    coverage: z.array(sourceCoverageSchema).length(coverageSourceSchema.options.length),
    findings: z.array(releaseFindingSchema),
    historicalMatches: z.array(historicalMatchSchema).max(3),
    historyStatus: historyStatusSchema,
    readiness: readinessStatusSchema,
    release: releaseVersionSchema,
  })
  .strict()
  .superRefine((assessment, context) => {
    const coverageSources = assessment.coverage.map((coverage) => coverage.source);
    if (new Set(coverageSources).size !== coverageSources.length) {
      context.addIssue({
        code: "custom",
        message: "Assessment coverage sources must be unique",
        path: ["coverage"],
      });
    }

    const findingIds = assessment.findings.map((finding) => finding.id);
    if (new Set(findingIds).size !== findingIds.length) {
      context.addIssue({
        code: "custom",
        message: "Assessment finding IDs must be unique",
        path: ["findings"],
      });
    }

    if (assessment.readiness === "READY") {
      if (assessment.coverage.some((coverage) => coverage.status !== "COMPLETE")) {
        context.addIssue({
          code: "custom",
          message: "A ready assessment requires complete source coverage",
          path: ["coverage"],
        });
      }

      if (assessment.findings.length > 0) {
        context.addIssue({
          code: "custom",
          message: "A ready assessment cannot contain actionable findings",
          path: ["findings"],
        });
      }
    }

    if (
      assessment.readiness === "BLOCKED" &&
      !assessment.findings.some((finding) => finding.severity === "BLOCKING")
    ) {
      context.addIssue({
        code: "custom",
        message: "A blocked assessment requires a blocking finding",
        path: ["findings"],
      });
    }

    if (
      assessment.readiness !== "BLOCKED" &&
      assessment.findings.some((finding) => finding.severity === "BLOCKING")
    ) {
      context.addIssue({
        code: "custom",
        message: "A blocking finding requires blocked readiness",
        path: ["readiness"],
      });
    }
  });

export type ReadinessStatus = z.infer<typeof readinessStatusSchema>;
export type ReleaseFinding = z.infer<typeof releaseFindingSchema>;
export type SourceCoverage = z.infer<typeof sourceCoverageSchema>;
export type HistoricalMatch = z.infer<typeof historicalMatchSchema>;
export type HistoryStatus = z.infer<typeof historyStatusSchema>;
export type GetReleaseAssessmentRequest = z.infer<typeof getReleaseAssessmentRequestSchema>;
export type ReleaseAssessment = z.infer<typeof releaseAssessmentSchema>;
