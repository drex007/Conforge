import { describe, expect, it } from "vitest";

import {
  getReleaseAssessmentRequestSchema,
  releaseAssessmentSchema,
} from "../../packages/contracts/src/index.js";

const release = {
  archived: false,
  id: "10001",
  name: "Card Issuance 2.4",
  projectId: "10000",
  projectKey: "PAY",
  releaseDate: "2026-12-12",
  released: false,
};

const completeCoverage = [
  {
    checkedItemCount: 4,
    source: "JIRA_RELEASE_WORK",
    status: "COMPLETE",
    summary: "Four release issues checked",
  },
  {
    checkedItemCount: 1,
    source: "JIRA_INCOMING_BLOCKERS",
    status: "COMPLETE",
    summary: "One blocker relationship checked",
  },
  {
    checkedItemCount: 1,
    source: "JIRA_REQUIRED_VERIFICATION",
    status: "COMPLETE",
    summary: "One required verification checked",
  },
  {
    checkedItemCount: 1,
    source: "TEAMWORK_GRAPH_PULL_REQUESTS",
    status: "COMPLETE",
    summary: "One linked pull request checked",
  },
  {
    checkedItemCount: 0,
    source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
    status: "COMPLETE" as const,
    summary: "No linked deployments found",
  },
] as const;

describe("release assessment contract", () => {
  it("accepts a ready assessment with complete coverage and no findings", () => {
    const result = releaseAssessmentSchema.parse({
      checkedAt: "2026-11-29T12:00:00Z",
      coverage: completeCoverage,
      findings: [],
      areaTags: [],
      historicalMatches: [],
      historyStatus: "AVAILABLE" as const,
      readiness: "READY",
      release,
    });

    expect(result.readiness).toBe("READY");
  });

  it("rejects ready when any source is incomplete", () => {
    const result = releaseAssessmentSchema.safeParse({
      checkedAt: "2026-11-29T12:00:00Z",
      coverage: [
        ...completeCoverage.slice(0, 3),
        {
          checkedItemCount: 0,
          source: "TEAMWORK_GRAPH_PULL_REQUESTS",
          status: "INCOMPLETE",
          summary: "The pull request query was truncated",
        },
        {
          checkedItemCount: 0,
          source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
          status: "COMPLETE" as const,
          summary: "No linked deployments found",
        },
      ],
      findings: [],
      areaTags: [],
      historicalMatches: [],
      historyStatus: "AVAILABLE" as const,
      readiness: "READY",
      release,
    });

    expect(result.success).toBe(false);
  });

  it("rejects blocked without a blocking finding", () => {
    const result = releaseAssessmentSchema.safeParse({
      checkedAt: "2026-11-29T12:00:00Z",
      coverage: completeCoverage,
      findings: [],
      areaTags: [],
      historicalMatches: [],
      historyStatus: "AVAILABLE" as const,
      readiness: "BLOCKED",
      release,
    });

    expect(result.success).toBe(false);
  });

  it("rejects extra request fields", () => {
    const result = getReleaseAssessmentRequestSchema.safeParse({
      projectKey: "PAY",
      secretOverride: true,
      versionId: "10001",
    });

    expect(result.success).toBe(false);
  });
});
