import { describe, expect, it } from "vitest";

import {
  evaluateReleaseAssessment,
  matchHistoricalOutcomes,
  type HistoricalOutcomeEvidence,
} from "../../packages/readiness/src/index.js";

function outcome(
  versionId: string,
  areaTags: string[],
  recordedAt: string,
): HistoricalOutcomeEvidence {
  return {
    areaTags,
    decision: "SHIP",
    lesson: `Lesson from ${versionId}`,
    observation: `Observation from ${versionId}`,
    originalReviewUrl: `https://example.atlassian.net/review/${versionId}`,
    outcome: "ISSUES_OBSERVED",
    recordedAt,
    versionId,
    versionName: `Version ${versionId}`,
  };
}

describe("historical outcome matching", () => {
  it("ranks by shared exact tags, then most recent, and keeps three matches", () => {
    const matches = matchHistoricalOutcomes({
      currentAreaTags: ["conforge-area-card-issuance", "conforge-area-payments"],
      currentVersionId: "current",
      outcomes: [
        outcome("old-one-tag", ["conforge-area-payments"], "2026-01-01T00:00:00Z"),
        outcome(
          "two-tags",
          ["conforge-area-card-issuance", "conforge-area-payments"],
          "2026-01-02T00:00:00Z",
        ),
        outcome("new-one-tag", ["conforge-area-card-issuance"], "2026-03-01T00:00:00Z"),
        outcome("mid-one-tag", ["conforge-area-payments"], "2026-02-01T00:00:00Z"),
        outcome("unrelated", ["conforge-area-onboarding"], "2026-04-01T00:00:00Z"),
        outcome("current", ["conforge-area-payments"], "2026-05-01T00:00:00Z"),
      ],
    });

    expect(matches.map((match) => match.versionId)).toEqual([
      "two-tags",
      "new-one-tag",
      "mid-one-tag",
    ]);
    expect(matches[0]).toMatchObject({
      lesson: "Lesson from two-tags",
      sharedAreaTags: ["conforge-area-card-issuance", "conforge-area-payments"],
    });
  });

  it("does not match prefixes or similar tags", () => {
    expect(
      matchHistoricalOutcomes({
        currentAreaTags: ["conforge-area-card"],
        currentVersionId: "current",
        outcomes: [outcome("prior", ["conforge-area-card-issuance"], "2026-01-01T00:00:00Z")],
      }),
    ).toEqual([]);
  });

  it("returns no matches when the current release has no area tags", () => {
    expect(
      matchHistoricalOutcomes({
        currentAreaTags: [],
        currentVersionId: "current",
        outcomes: [outcome("prior", ["conforge-area-payments"], "2026-01-01T00:00:00Z")],
      }),
    ).toEqual([]);
  });
});

describe("historical outcomes in an assessment", () => {
  const release = {
    archived: false,
    id: "10002",
    name: "Card Issuance 2.5",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: null,
    released: false,
  };
  const releaseIssues = [
    {
      assignee: null,
      id: "1",
      key: "PAY-1",
      labels: ["conforge-required", "conforge-area-card-issuance"],
      statusCategoryKey: "done",
    },
  ];
  const fullCoverage = {
    incomingBlockers: { blockers: [], uniqueTargetCount: 0, unverifiedTargetCount: 0 },
    linkedDeployments: {
      deployments: [],
      incompleteIssueCount: 0,
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    },
    linkedPullRequests: {
      incompleteIssueCount: 0,
      pullRequests: [],
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    },
  };

  it("reports matches as advisory without changing readiness", () => {
    const assessment = evaluateReleaseAssessment({
      checkedAt: "2026-12-01T00:00:00Z",
      historicalOutcomes: [
        outcome("10001", ["conforge-area-card-issuance"], "2026-11-01T00:00:00Z"),
      ],
      ...fullCoverage,
      release,
      releaseIssues,
      siteUrl: "https://example.atlassian.net",
    });

    expect(assessment.readiness).toBe("READY");
    expect(assessment.findings).toEqual([]);
    expect(assessment.areaTags).toEqual(["conforge-area-card-issuance"]);
    expect(assessment.historyStatus).toBe("AVAILABLE");
    expect(assessment.historicalMatches).toHaveLength(1);
  });

  it("marks history unavailable without affecting readiness", () => {
    const assessment = evaluateReleaseAssessment({
      checkedAt: "2026-12-01T00:00:00Z",
      historicalOutcomes: null,
      ...fullCoverage,
      release,
      releaseIssues,
      siteUrl: "https://example.atlassian.net",
    });

    expect(assessment.readiness).toBe("READY");
    expect(assessment.historyStatus).toBe("UNAVAILABLE");
    expect(assessment.historicalMatches).toEqual([]);
  });
});
