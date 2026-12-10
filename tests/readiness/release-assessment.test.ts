import { describe, expect, it } from "vitest";

import { releaseAssessmentSchema } from "../../packages/contracts/src/index.js";
import {
  evaluateReleaseAssessment,
  type EvaluateReleaseAssessmentInput,
} from "../../packages/readiness/src/index.js";

const release = {
  archived: false,
  id: "10001",
  name: "Payments 2.0",
  projectId: "10000",
  projectKey: "PAY",
  releaseDate: "2026-12-12",
  released: false,
};

function input(
  overrides: Partial<EvaluateReleaseAssessmentInput> = {},
): EvaluateReleaseAssessmentInput {
  return {
    checkedAt: "2026-11-30T12:00:00.000Z",
    incomingBlockers: {
      blockers: [],
      uniqueTargetCount: 0,
      unverifiedTargetCount: 0,
    },
    linkedDeployments: {
      deployments: [],
      incompleteIssueCount: 0,
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    },
    linkedPullRequests: {
      incompleteIssueCount: 0,
      pullRequests: [
        {
          id: "ari:cloud:github::pull-request/1",
          releaseIssueIds: ["30001"],
          reviewers: [],
          status: "MERGED",
          title: "Payments PR 1",
          url: "https://github.com/example/payments/pull/1",
        },
      ],
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    },
    release,
    releaseIssues: [
      {
        assignee: { accountId: "account-1", displayName: "Katherine Johnson" },
        id: "30001",
        key: "PAY-1",
        labels: ["conforge-required"],
        statusCategoryKey: "done",
      },
    ],
    siteUrl: "https://example.atlassian.net",
    ...overrides,
  };
}

describe("release assessment evaluation", () => {
  it("assembles a contract-valid ready assessment with all four coverage sources", () => {
    const assessment = evaluateReleaseAssessment(input());

    expect(releaseAssessmentSchema.parse(assessment)).toEqual(assessment);
    expect(assessment).toMatchObject({
      checkedAt: "2026-11-30T12:00:00.000Z",
      findings: [],
      areaTags: [],
      historicalMatches: [],
      historyStatus: "AVAILABLE" as const,
      readiness: "READY",
      release,
    });
    expect(assessment.coverage).toEqual([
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
        checkedItemCount: 1,
        source: "TEAMWORK_GRAPH_PULL_REQUESTS",
        status: "COMPLETE",
        summary: "1 linked pull request checked",
      },
      {
        checkedItemCount: 0,
        source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
        status: "COMPLETE" as const,
        summary: "No linked deployments found",
      },
    ]);
  });

  it("uses blocking precedence and globally orders findings by severity and stable ID", () => {
    const assessment = evaluateReleaseAssessment(
      input({
        incomingBlockers: {
          blockers: [
            {
              assignee: null,
              id: "40001",
              key: "PLAT-1",
              statusCategoryKey: "indeterminate",
            },
          ],
          uniqueTargetCount: 1,
          unverifiedTargetCount: 0,
        },
        linkedPullRequests: {
          incompleteIssueCount: 0,
          pullRequests: [
            {
              id: "ari:cloud:github::pull-request/1",
              releaseIssueIds: ["30001"],
              reviewers: [{ approvalStatus: "UNAPPROVED", displayName: "Dorothy Vaughan" }],
              status: "OPEN",
              title: "Payments PR 1",
              url: "https://github.com/example/payments/pull/1",
            },
          ],
          queriedIssueCount: 1,
          releaseIssueCount: 1,
        },
        releaseIssues: [
          {
            assignee: { accountId: "account-1", displayName: "Katherine Johnson" },
            id: "30001",
            key: "PAY-1",
            labels: ["conforge-required"],
            statusCategoryKey: "indeterminate",
          },
        ],
      }),
    );

    expect(assessment.readiness).toBe("BLOCKED");
    expect(assessment.findings.map((finding) => [finding.severity, finding.id])).toEqual([
      ["BLOCKING", "jira.incoming_blocker.open:40001"],
      ["BLOCKING", "jira.required_verification.incomplete:30001"],
      ["REVIEW", "graph.pull_request.review:ari:cloud:github::pull-request/1"],
    ]);
    expect(assessment.findings[2]?.contact).toEqual({
      displayName: "Dorothy Vaughan",
      role: "REQUESTED_REVIEWER",
    });
  });

  it("falls back from an unavailable requested reviewer to a corresponding Jira assignee", () => {
    const assessment = evaluateReleaseAssessment(
      input({
        linkedPullRequests: {
          incompleteIssueCount: 0,
          pullRequests: [
            {
              id: "ari:cloud:github::pull-request/1",
              releaseIssueIds: ["30001"],
              reviewers: [{ approvalStatus: "APPROVED", displayName: "Dorothy Vaughan" }],
              status: "OPEN",
              title: "Payments PR 1",
              url: "https://github.com/example/payments/pull/1",
            },
          ],
          queriedIssueCount: 1,
          releaseIssueCount: 1,
        },
      }),
    );

    expect(assessment.findings[0]?.contact).toEqual({
      accountId: "account-1",
      displayName: "Katherine Johnson",
      role: "JIRA_ASSIGNEE",
    });
  });

  it("marks independent source failures unavailable without discarding verified Jira evidence", () => {
    const assessment = evaluateReleaseAssessment(
      input({
        incomingBlockers: null,
        linkedDeployments: null,
        linkedPullRequests: null,
      }),
    );

    expect(assessment.readiness).toBe("NEEDS_REVIEW");
    expect(assessment.findings).toEqual([]);
    expect(assessment.coverage).toEqual(
      expect.arrayContaining([
        {
          checkedItemCount: 0,
          source: "JIRA_INCOMING_BLOCKERS",
          status: "UNAVAILABLE",
          summary: "Incoming blocker evidence is unavailable",
        },
        {
          checkedItemCount: 0,
          source: "TEAMWORK_GRAPH_PULL_REQUESTS",
          status: "UNAVAILABLE",
          summary: "Linked pull request evidence is unavailable",
        },
        {
          checkedItemCount: 0,
          source: "TEAMWORK_GRAPH_DEPLOYMENTS",
          status: "UNAVAILABLE",
          summary: "Linked deployment evidence is unavailable",
        },
      ]),
    );
    expect(() => releaseAssessmentSchema.parse(assessment)).not.toThrow();
  });

  it("retains incomplete snapshots and verified findings from separate sources", () => {
    const assessment = evaluateReleaseAssessment(
      input({
        incomingBlockers: {
          blockers: [],
          uniqueTargetCount: 1,
          unverifiedTargetCount: 1,
        },
        linkedPullRequests: {
          incompleteIssueCount: 1,
          pullRequests: [
            {
              id: "ari:cloud:github::pull-request/1",
              releaseIssueIds: ["30001"],
              reviewers: [],
              status: "OPEN",
              title: "Payments PR 1",
              url: "https://github.com/example/payments/pull/1",
            },
          ],
          queriedIssueCount: 1,
          releaseIssueCount: 1,
        },
      }),
    );

    expect(assessment.readiness).toBe("NEEDS_REVIEW");
    expect(assessment.findings).toHaveLength(1);
    expect(
      assessment.coverage.find((entry) => entry.source === "JIRA_INCOMING_BLOCKERS"),
    ).toHaveProperty("status", "INCOMPLETE");
    expect(
      assessment.coverage.find((entry) => entry.source === "TEAMWORK_GRAPH_PULL_REQUESTS"),
    ).toHaveProperty("status", "INCOMPLETE");
  });
});
