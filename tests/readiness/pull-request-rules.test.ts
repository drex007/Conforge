import { describe, expect, it } from "vitest";

import { releaseFindingSchema, sourceCoverageSchema } from "../../packages/contracts/src/index.js";
import {
  determineReadiness,
  evaluateLinkedPullRequestRules,
  type LinkedPullRequestEvidence,
} from "../../packages/readiness/src/index.js";

function pullRequest(
  id: string,
  overrides: Partial<LinkedPullRequestEvidence> = {},
): LinkedPullRequestEvidence {
  return {
    id: `ari:cloud:github::pull-request/${id}`,
    reviewers: [{ approvalStatus: "UNAPPROVED", displayName: "Katherine Johnson" }],
    status: "OPEN",
    title: `Payments PR ${id}`,
    url: `https://github.com/example/payments/pull/${id}`,
    ...overrides,
  };
}

describe("linked pull request readiness rules", () => {
  it.each(["OPEN", "DRAFT", "UNKNOWN"] as const)(
    "requires review for a %s pull request",
    (status) => {
      const result = evaluateLinkedPullRequestRules({
        incompleteIssueCount: 0,
        pullRequests: [pullRequest("1", { status })],
        queriedIssueCount: 1,
        releaseIssueCount: 1,
      });

      expect(result.findings).toEqual([
        expect.objectContaining({
          category: "LINKED_PULL_REQUEST",
          id: "graph.pull_request.review:ari:cloud:github::pull-request/1",
          ruleId: "graph.pull_request.active",
          severity: "REVIEW",
        }),
      ]);
      expect(result.findings[0]?.evidence).toEqual({
        label: "Payments PR 1",
        url: "https://github.com/example/payments/pull/1",
      });
      expect(result.findings[0]?.contact).toEqual({
        displayName: "Katherine Johnson",
        role: "REQUESTED_REVIEWER",
      });
      expect(determineReadiness(result)).toBe("NEEDS_REVIEW");
    },
  );

  it.each(["MERGED", "DECLINED"] as const)(
    "does not create an active finding for a %s pull request",
    (status) => {
      const result = evaluateLinkedPullRequestRules({
        incompleteIssueCount: 0,
        pullRequests: [pullRequest("1", { status })],
        queriedIssueCount: 1,
        releaseIssueCount: 1,
      });

      expect(result.findings).toEqual([]);
      expect(determineReadiness(result)).toBe("READY");
    },
  );

  it("distinguishes a complete empty query from incomplete Graph evidence", () => {
    const complete = evaluateLinkedPullRequestRules({
      incompleteIssueCount: 0,
      pullRequests: [],
      queriedIssueCount: 2,
      releaseIssueCount: 2,
    });
    const incomplete = evaluateLinkedPullRequestRules({
      incompleteIssueCount: 1,
      pullRequests: [],
      queriedIssueCount: 2,
      releaseIssueCount: 2,
    });

    expect(complete.coverage[0]).toEqual({
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS",
      status: "COMPLETE",
      summary: "No linked pull requests found",
    });
    expect(incomplete.coverage[0]).toEqual({
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS",
      status: "INCOMPLETE",
      summary: "0 linked pull requests found; evidence incomplete for 1 release issue",
    });
    expect(determineReadiness(incomplete)).toBe("NEEDS_REVIEW");
  });

  it("keeps verified pull requests when coverage is incomplete", () => {
    const result = evaluateLinkedPullRequestRules({
      incompleteIssueCount: 1,
      pullRequests: [pullRequest("1", { status: "MERGED" })],
      queriedIssueCount: 1,
      releaseIssueCount: 2,
    });

    expect(result.coverage[0]).toEqual({
      checkedItemCount: 1,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS",
      status: "INCOMPLETE",
      summary: "1 linked pull request found; evidence incomplete for 1 release issue",
    });
    expect(result.findings).toEqual([]);
  });

  it("omits evidence only when Graph has no pull request URL", () => {
    const result = evaluateLinkedPullRequestRules({
      incompleteIssueCount: 0,
      pullRequests: [pullRequest("1", { url: null })],
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    });

    expect(result.findings[0]).not.toHaveProperty("evidence");
  });

  it("rejects duplicate pull requests, inconsistent counts, and insecure URLs", () => {
    expect(() =>
      evaluateLinkedPullRequestRules({
        incompleteIssueCount: 0,
        pullRequests: [pullRequest("1"), pullRequest("1")],
        queriedIssueCount: 1,
        releaseIssueCount: 1,
      }),
    ).toThrow("Linked pull request evidence counts are inconsistent");
    expect(() =>
      evaluateLinkedPullRequestRules({
        incompleteIssueCount: 0,
        pullRequests: [],
        queriedIssueCount: 2,
        releaseIssueCount: 1,
      }),
    ).toThrow("Linked pull request evidence counts are inconsistent");
    expect(() =>
      evaluateLinkedPullRequestRules({
        incompleteIssueCount: 0,
        pullRequests: [pullRequest("1", { url: "http://github.example/pull/1" })],
        queriedIssueCount: 1,
        releaseIssueCount: 1,
      }),
    ).toThrow("Pull request evidence URLs must use HTTPS");
  });

  it("emits findings and coverage compatible with the shared API contracts", () => {
    const result = evaluateLinkedPullRequestRules({
      incompleteIssueCount: 0,
      pullRequests: [pullRequest("1")],
      queriedIssueCount: 1,
      releaseIssueCount: 1,
    });

    expect(() =>
      result.findings.map((finding) => releaseFindingSchema.parse(finding)),
    ).not.toThrow();
    expect(() =>
      result.coverage.map((coverage) => sourceCoverageSchema.parse(coverage)),
    ).not.toThrow();
  });
});
