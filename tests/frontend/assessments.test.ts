import { describe, expect, it } from "vitest";

import { parseReleaseAssessment } from "../../apps/frontend/src/assessments.js";
import { releaseAssessmentSchema } from "../../packages/contracts/src/index.js";

const assessment = {
  checkedAt: "2026-11-30T14:30:00.000Z",
  coverage: [
    {
      checkedItemCount: 1,
      source: "JIRA_RELEASE_WORK",
      status: "COMPLETE",
      summary: "1 release issue checked",
    },
    {
      checkedItemCount: 0,
      source: "JIRA_INCOMING_BLOCKERS",
      status: "COMPLETE",
      summary: "No incoming blocker links found",
    },
    {
      checkedItemCount: 1,
      source: "JIRA_REQUIRED_VERIFICATION",
      status: "COMPLETE",
      summary: "1 required verification checked",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS",
      status: "INCOMPLETE",
      summary: "Pull request evidence is incomplete",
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
  readiness: "NEEDS_REVIEW",
  release: {
    archived: false,
    id: "10001",
    name: "Payments 2.0",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: "2026-12-12",
    released: false,
  },
};

describe("frontend assessment data", () => {
  it("parses API data using the shared release assessment contract", () => {
    const result = parseReleaseAssessment(assessment);

    expect(releaseAssessmentSchema.parse(result)).toEqual(result);
  });

  it("rejects malformed or logically inconsistent assessments", () => {
    expect(() => parseReleaseAssessment({ ...assessment, checkedAt: "not-a-date" })).toThrow(
      "invalid release assessment",
    );
    expect(() =>
      parseReleaseAssessment({
        ...assessment,
        findings: [],
        readiness: "READY",
      }),
    ).toThrow("invalid release assessment");
  });
});
