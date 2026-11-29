import { describe, expect, it } from "vitest";

import { releaseFindingSchema, sourceCoverageSchema } from "../../packages/contracts/src/index.js";
import {
  determineReadiness,
  evaluateJiraIncomingBlockerRules,
  type JiraIncomingBlockerEvidence,
} from "../../packages/readiness/src/index.js";

function blocker(
  id: string,
  overrides: Partial<JiraIncomingBlockerEvidence> = {},
): JiraIncomingBlockerEvidence {
  return {
    assignee: { accountId: "account-1", displayName: "Grace Hopper" },
    id,
    key: `PLAT-${id}`,
    statusCategoryKey: "indeterminate",
    ...overrides,
  };
}

describe("incoming blocker readiness rules", () => {
  it("creates a blocking finding for each verified open blocker", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [blocker("20001")],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 1,
      unverifiedTargetCount: 0,
    });

    expect(result).toEqual({
      coverage: [
        {
          checkedItemCount: 1,
          source: "JIRA_INCOMING_BLOCKERS",
          status: "COMPLETE",
          summary: "1 incoming blocker target verified",
        },
      ],
      findings: [
        {
          category: "INCOMING_BLOCKER",
          contact: {
            accountId: "account-1",
            displayName: "Grace Hopper",
            role: "JIRA_ASSIGNEE",
          },
          evidence: {
            label: "PLAT-20001",
            url: "https://example.atlassian.net/browse/PLAT-20001",
          },
          id: "jira.incoming_blocker.open:20001",
          nextAction: "Resolve PLAT-20001 or remove the blocking relationship before releasing.",
          ruleId: "jira.incoming_blocker.open",
          severity: "BLOCKING",
          summary: "PLAT-20001 is blocking this release and is not complete.",
        },
      ],
    });
    expect(determineReadiness(result)).toBe("BLOCKED");
  });

  it("clears the blocker finding when Jira reports the target as done", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [blocker("20001", { statusCategoryKey: "DONE" })],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 1,
      unverifiedTargetCount: 0,
    });

    expect(result.findings).toEqual([]);
    expect(determineReadiness(result)).toBe("READY");
  });

  it("marks coverage incomplete without exposing unverified blocker identities", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 2,
      unverifiedTargetCount: 2,
    });

    expect(result).toEqual({
      coverage: [
        {
          checkedItemCount: 0,
          source: "JIRA_INCOMING_BLOCKERS",
          status: "INCOMPLETE",
          summary: "0 incoming blocker targets verified; 2 could not be verified",
        },
      ],
      findings: [],
    });
    expect(determineReadiness(result)).toBe("NEEDS_REVIEW");
  });

  it("keeps blocking precedence when separate blocker evidence is incomplete", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [blocker("20001")],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 2,
      unverifiedTargetCount: 1,
    });

    expect(result.coverage[0]?.status).toBe("INCOMPLETE");
    expect(determineReadiness(result)).toBe("BLOCKED");
  });

  it("returns complete empty coverage when no blocker links exist", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 0,
      unverifiedTargetCount: 0,
    });

    expect(result.coverage[0]).toEqual({
      checkedItemCount: 0,
      source: "JIRA_INCOMING_BLOCKERS",
      status: "COMPLETE",
      summary: "No incoming blocker links found",
    });
  });

  it("rejects duplicate blockers or inconsistent evidence counts", () => {
    expect(() =>
      evaluateJiraIncomingBlockerRules({
        blockers: [blocker("20001"), blocker("20001")],
        siteUrl: "https://example.atlassian.net",
        uniqueTargetCount: 2,
        unverifiedTargetCount: 0,
      }),
    ).toThrow("Incoming blocker evidence counts are inconsistent");
    expect(() =>
      evaluateJiraIncomingBlockerRules({
        blockers: [],
        siteUrl: "https://example.atlassian.net",
        uniqueTargetCount: 1,
        unverifiedTargetCount: 0,
      }),
    ).toThrow("Incoming blocker evidence counts are inconsistent");
  });

  it("emits findings and coverage compatible with the shared API contracts", () => {
    const result = evaluateJiraIncomingBlockerRules({
      blockers: [blocker("20001", { assignee: null })],
      siteUrl: "https://example.atlassian.net",
      uniqueTargetCount: 1,
      unverifiedTargetCount: 0,
    });

    expect(() =>
      result.findings.map((finding) => releaseFindingSchema.parse(finding)),
    ).not.toThrow();
    expect(() =>
      result.coverage.map((coverage) => sourceCoverageSchema.parse(coverage)),
    ).not.toThrow();
  });
});
