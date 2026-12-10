import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@forge/bridge", () => ({ invokeRemote: vi.fn(() => new Promise(() => undefined)) }));

import type { ReleaseAssessment } from "../../apps/frontend/src/assessments.js";
import { HistoryPanel } from "../../apps/frontend/src/history-panel.js";
import { DecisionForm, OutcomeForm } from "../../apps/frontend/src/timeline-panel.js";

const baseAssessment: ReleaseAssessment = {
  areaTags: ["conforge-area-card-issuance"],
  checkedAt: "2026-12-01T10:00:00.000Z",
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
      status: "COMPLETE",
      summary: "No linked pull requests found",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
      status: "COMPLETE" as const,
      summary: "No linked deployments found",
    },
  ],
  findings: [],
  historicalMatches: [],
  historyStatus: "AVAILABLE",
  readiness: "READY",
  release: {
    archived: false,
    id: "10002",
    name: "Card Issuance 2.5",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: null,
    released: false,
  },
};

const match = {
  decision: "SHIP" as const,
  lesson: "Verify the balance with a background provider call after creation.",
  observation: "The provider omitted the card balance even though sandbox returned it.",
  originalReviewUrl:
    "https://example.atlassian.net/jira/software/projects/PAY/apps/a/e/versions/10001",
  outcome: "ISSUES_OBSERVED" as const,
  sharedAreaTags: ["conforge-area-card-issuance"],
  versionId: "10001",
  versionName: "Card Issuance 2.4",
};

describe("history panel", () => {
  it("shows the lesson, shared tags, and an in-app route to the original review", () => {
    const html = renderToStaticMarkup(
      <HistoryPanel
        assessment={{ ...baseAssessment, historicalMatches: [match] }}
        onOpenVersion={vi.fn()}
        selectableVersionIds={new Set(["10001"])}
      />,
    );

    expect(html).toContain("Verify the balance with a background provider call");
    expect(html).toContain("Issues observed");
    expect(html).toContain("conforge-area-card-issuance");
    expect(html).toContain("Open the Card Issuance 2.4 review");
    expect(html).toContain("do not change current readiness");
  });

  it("links out when the prior version is no longer selectable", () => {
    const html = renderToStaticMarkup(
      <HistoryPanel
        assessment={{ ...baseAssessment, historicalMatches: [match] }}
        onOpenVersion={vi.fn()}
        selectableVersionIds={new Set()}
      />,
    );

    expect(html).toContain(`href="${match.originalReviewUrl}"`);
  });

  it.each([
    [{ areaTags: [] }, "No release area tags"],
    [{}, "No matching rollout history"],
    [{ historyStatus: "UNAVAILABLE" as const }, "Past outcomes are unavailable"],
  ])("renders the empty state for %o", (overrides, title) => {
    const html = renderToStaticMarkup(
      <HistoryPanel
        assessment={{ ...baseAssessment, ...overrides }}
        onOpenVersion={undefined}
        selectableVersionIds={new Set()}
      />,
    );

    expect(html).toContain(title);
  });
});

describe("release record forms", () => {
  it("labels the decision as separate from the assessment and requires a reason", () => {
    const html = renderToStaticMarkup(
      <DecisionForm
        assessment={baseAssessment}
        onAssessmentChanged={vi.fn()}
        onSaved={vi.fn()}
        onTimelineChanged={vi.fn()}
        projectKey="PAY"
        revision={0}
        versionId="10002"
      />,
    );

    expect(html).toContain("stored separately from Conforge&#x27;s assessment");
    expect(html).toContain("Reason (required)");
    expect(html).toContain('name="decision"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
  });

  it("explains outcome visibility before saving", () => {
    const html = renderToStaticMarkup(
      <OutcomeForm
        onSaved={vi.fn()}
        onTimelineChanged={vi.fn()}
        projectKey="PAY"
        revision={2}
        shipDecisionEventId="409a8a9b-49f3-4823-bcd8-d808ccdbf56f"
        versionId="10001"
      />,
    );

    expect(html).toContain("visible to anyone who can browse this project");
    expect(html).toContain("Project-visible area tags saved with this outcome");
    expect(html).toContain("Issues observed");
    expect(html).toContain("Rolled back");
  });
});
