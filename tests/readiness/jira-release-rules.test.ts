import { describe, expect, it } from "vitest";

import { releaseFindingSchema, sourceCoverageSchema } from "../../packages/contracts/src/index.js";
import {
  collectProjectVisibleAreaTags,
  determineReadiness,
  evaluateJiraReleaseRules,
  type JiraReleaseIssueEvidence,
} from "../../packages/readiness/src/index.js";

function issue(
  id: string,
  overrides: Partial<JiraReleaseIssueEvidence> = {},
): JiraReleaseIssueEvidence {
  return {
    assignee: { accountId: "account-1", displayName: "Ada Lovelace" },
    id,
    key: `PAY-${id}`,
    labels: [],
    statusCategoryKey: "done",
    ...overrides,
  };
}

describe("Jira release readiness rules", () => {
  it("blocks an incomplete required verification without duplicating its release-work finding", () => {
    const result = evaluateJiraReleaseRules({
      issues: [
        issue("101", {
          key: "PAY-101",
          labels: ["conforge-required"],
          statusCategoryKey: "indeterminate",
        }),
        issue("102", { key: "PAY-102", statusCategoryKey: "new" }),
      ],
      siteUrl: "https://example.atlassian.net",
    });

    expect(result.findings).toEqual([
      {
        category: "REQUIRED_VERIFICATION",
        contact: {
          accountId: "account-1",
          displayName: "Ada Lovelace",
          role: "JIRA_ASSIGNEE",
        },
        evidence: {
          label: "PAY-101",
          url: "https://example.atlassian.net/browse/PAY-101",
        },
        id: "jira.required_verification.incomplete:101",
        nextAction: "Complete the required verification in PAY-101 before releasing.",
        ruleId: "jira.required_verification.incomplete",
        severity: "BLOCKING",
        summary: "Required verification PAY-101 is not complete.",
      },
      expect.objectContaining({
        category: "RELEASE_WORK",
        id: "jira.release_work.incomplete:102",
        severity: "REVIEW",
      }),
    ]);
    expect(result.findings).toHaveLength(2);
    expect(determineReadiness(result)).toBe("BLOCKED");
  });

  it("returns no findings when all release work and required verification are done", () => {
    const result = evaluateJiraReleaseRules({
      issues: [
        issue("101", { labels: ["conforge-required"] }),
        issue("102", { labels: ["documentation"] }),
      ],
      siteUrl: "https://example.atlassian.net",
    });

    expect(result).toEqual({
      coverage: [
        {
          checkedItemCount: 2,
          source: "JIRA_RELEASE_WORK",
          status: "COMPLETE",
          summary: "2 release issues checked",
        },
        {
          checkedItemCount: 1,
          source: "JIRA_REQUIRED_VERIFICATION",
          status: "COMPLETE",
          summary: "1 required verification checked",
        },
      ],
      findings: [],
    });
    expect(determineReadiness(result)).toBe("READY");
  });

  it("requires review when no required verification is defined", () => {
    const result = evaluateJiraReleaseRules({
      issues: [issue("101")],
      siteUrl: "https://example.atlassian.net",
    });

    expect(result.findings).toEqual([
      expect.objectContaining({
        id: "jira.required_verification.missing",
        severity: "REVIEW",
      }),
    ]);
    expect(determineReadiness(result)).toBe("NEEDS_REVIEW");
  });

  it("reports both empty release work and missing required verification", () => {
    const result = evaluateJiraReleaseRules({
      issues: [],
      siteUrl: "https://example.atlassian.net",
    });

    expect(result.findings.map((finding) => finding.id)).toEqual([
      "jira.release_work.empty",
      "jira.required_verification.missing",
    ]);
    expect(result.coverage.map((coverage) => coverage.checkedItemCount)).toEqual([0, 0]);
    expect(determineReadiness(result)).toBe("NEEDS_REVIEW");
  });

  it("uses Jira status-category keys instead of custom status names", () => {
    const result = evaluateJiraReleaseRules({
      issues: [
        issue("101", {
          labels: ["conforge-required"],
          statusCategoryKey: "DONE",
        }),
      ],
      siteUrl: "https://example.atlassian.net",
    });

    expect(result.findings).toEqual([]);
  });

  it("uses verdict precedence independently of source ordering", () => {
    expect(
      determineReadiness({
        coverage: [{ status: "UNAVAILABLE" }],
        findings: [{ severity: "BLOCKING" }, { severity: "ADVISORY" }],
      }),
    ).toBe("BLOCKED");
    expect(
      determineReadiness({
        coverage: [{ status: "INCOMPLETE" }],
        findings: [],
      }),
    ).toBe("NEEDS_REVIEW");
    expect(
      determineReadiness({
        coverage: [{ status: "COMPLETE" }],
        findings: [{ severity: "ADVISORY" }],
      }),
    ).toBe("NEEDS_REVIEW");
  });

  it("emits findings and coverage compatible with the shared API contracts", () => {
    const result = evaluateJiraReleaseRules({
      issues: [
        issue("101", {
          assignee: null,
          labels: ["conforge-required"],
          statusCategoryKey: "new",
        }),
      ],
      siteUrl: "https://example.atlassian.net",
    });

    expect(() =>
      result.findings.map((finding) => releaseFindingSchema.parse(finding)),
    ).not.toThrow();
    expect(() =>
      result.coverage.map((coverage) => sourceCoverageSchema.parse(coverage)),
    ).not.toThrow();
  });

  it("refuses to emit insecure evidence links", () => {
    expect(() =>
      evaluateJiraReleaseRules({
        issues: [],
        siteUrl: "http://example.atlassian.net",
      }),
    ).toThrow("Jira evidence URLs must use HTTPS");
  });
});

describe("project-visible area tags", () => {
  it("collects sorted, unique area tags only from issues without issue security", () => {
    expect(
      collectProjectVisibleAreaTags([
        { hasIssueSecurity: false, labels: ["conforge-area-payments", "conforge-required"] },
        { hasIssueSecurity: true, labels: ["conforge-area-secret-project"] },
        {
          hasIssueSecurity: false,
          labels: ["conforge-area-card-issuance", "conforge-area-payments", "conforge-area-Bad"],
        },
      ]),
    ).toEqual(["conforge-area-card-issuance", "conforge-area-payments"]);
  });
});
