import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AssessmentPanel } from "../../apps/frontend/src/assessment-panel.js";
import type { ReleaseAssessment } from "../../apps/frontend/src/assessments.js";

const assessment = {
  checkedAt: "2026-11-30T14:30:00.000Z",
  coverage: [
    {
      checkedItemCount: 2,
      source: "JIRA_RELEASE_WORK",
      status: "COMPLETE",
      summary: "2 release issues checked",
    },
    {
      checkedItemCount: 1,
      source: "JIRA_INCOMING_BLOCKERS",
      status: "COMPLETE",
      summary: "1 incoming blocker target verified",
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
      status: "INCOMPLETE",
      summary: "1 linked pull request found; evidence incomplete for 1 release issue",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
      status: "COMPLETE" as const,
      summary: "No linked deployments found",
    },
  ],
  findings: [
    {
      category: "INCOMING_BLOCKER",
      evidence: {
        label: "PLAT-1",
        url: "https://example.atlassian.net/browse/PLAT-1",
      },
      id: "jira.incoming_blocker.open:40001",
      nextAction: "Resolve PLAT-1 before releasing.",
      ruleId: "jira.incoming_blocker.open",
      severity: "BLOCKING",
      summary: "PLAT-1 is blocking this release and is not complete.",
    },
    {
      category: "LINKED_PULL_REQUEST",
      contact: {
        displayName: "Dorothy Vaughan",
        role: "REQUESTED_REVIEWER",
      },
      evidence: {
        label: "Payments PR 1",
        url: "https://github.com/example/payments/pull/1",
      },
      id: "graph.pull_request.review:1",
      nextAction: "Review or close Payments PR 1 before releasing.",
      ruleId: "graph.pull_request.active",
      severity: "REVIEW",
      summary: "Payments PR 1 is open.",
    },
  ],
  areaTags: [],
  historicalMatches: [],
  historyStatus: "AVAILABLE" as const,
  readiness: "BLOCKED",
  release: {
    archived: false,
    id: "10001",
    name: "Payments 2.0",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: "2026-12-12",
    released: false,
  },
} satisfies ReleaseAssessment;

describe("assessment panel", () => {
  it("renders status, coverage, actionable evidence, contacts, and unassigned findings", () => {
    const html = renderToStaticMarkup(
      <AssessmentPanel
        assessment={assessment}
        isRefreshing={false}
        onRefresh={vi.fn()}
        refreshError={undefined}
        stale={false}
      />,
    );

    expect(html).toContain("Blocked");
    expect(html).toContain("Incoming blockers");
    expect(html).toContain("Linked pull requests");
    expect(html).toContain("Unassigned");
    expect(html).toContain("Dorothy Vaughan · Requested reviewer");
    expect(html).toContain('href="https://example.atlassian.net/browse/PLAT-1"');
    expect(html).toContain('target="_blank"');
  });

  it("marks retained assessment data as outdated after a failed refresh", () => {
    const html = renderToStaticMarkup(
      <AssessmentPanel
        assessment={assessment}
        isRefreshing={false}
        onRefresh={vi.fn()}
        refreshError="Release evidence is temporarily unavailable."
        stale
      />,
    );

    expect(html).toContain("Assessment may be outdated");
    expect(html).toContain("Release evidence is temporarily unavailable.");
    expect(html).toContain("Try refresh again");
  });

  it("does not present incomplete coverage as an all-clear when there are no findings", () => {
    const html = renderToStaticMarkup(
      <AssessmentPanel
        assessment={{ ...assessment, findings: [], readiness: "NEEDS_REVIEW" }}
        isRefreshing={false}
        onRefresh={vi.fn()}
        refreshError={undefined}
        stale={false}
      />,
    );

    expect(html).toContain("No verified finding requires action");
    expect(html).toContain("Review incomplete or unavailable source coverage");
    expect(html).not.toContain("All visible release checks are complete");
  });
});
