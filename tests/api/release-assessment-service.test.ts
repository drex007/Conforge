import { describe, expect, it, vi } from "vitest";

import { createReleaseAssessmentService } from "../../apps/api/src/assessment/service.js";
import { AppError } from "../../apps/api/src/errors/app-error.js";
import type { JiraIncomingBlockerSnapshot } from "../../apps/api/src/jira/blockers.js";
import type { JiraReleaseWorkSnapshot } from "../../apps/api/src/jira/release-work.js";
import type { LinkedPullRequestSnapshot } from "../../apps/api/src/teamwork-graph/pull-requests.js";
import { releaseAssessmentSchema } from "../../packages/contracts/src/index.js";

const releaseWork: JiraReleaseWorkSnapshot = {
  issues: [
    {
      assignee: { accountId: "account-1", displayName: "Katherine Johnson" },
      hasIssueSecurity: false,
      id: "30001",
      key: "PAY-1",
      labels: ["conforge-required"],
      links: [],
      statusCategoryKey: "done",
      statusCategoryName: "Done",
    },
  ],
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

const emptyBlockers: JiraIncomingBlockerSnapshot = {
  blockers: [],
  uniqueTargetCount: 0,
  unverifiedTargetCount: 0,
};

const mergedPullRequest: LinkedPullRequestSnapshot = {
  incompleteIssueCount: 0,
  pullRequests: [
    {
      displayId: "#1",
      id: "ari:cloud:github::pull-request/1",
      providerName: "GitHub",
      releaseIssueIds: ["30001"],
      reviewers: [],
      status: "MERGED",
      title: "Payments PR 1",
      url: "https://github.com/example/payments/pull/1",
    },
  ],
  queriedIssueCount: 1,
  releaseIssueCount: 1,
};

const serviceInput = {
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  cloudId: "cloud-1",
  projectKey: "PAY",
  siteUrl: "https://conforge-test.atlassian.net",
  userToken: "jira-user-token",
  versionId: "10001",
};

describe("release assessment service", () => {
  it("loads normalized sources and returns a contract-valid assessment", async () => {
    const loadJiraReleaseWork = vi.fn(async () => releaseWork);
    const resolveJiraIncomingBlockers = vi.fn(async () => emptyBlockers);
    const loadLinkedPullRequests = vi.fn(async () => mergedPullRequest);
    const loadAssessment = createReleaseAssessmentService({
      loadJiraReleaseWork,
      loadLinkedPullRequests,
      now: () => new Date("2026-11-30T14:30:00.000Z"),
      resolveJiraIncomingBlockers,
    });

    const assessment = await loadAssessment(serviceInput);

    expect(releaseAssessmentSchema.parse(assessment)).toEqual(assessment);
    expect(assessment).toMatchObject({
      checkedAt: "2026-11-30T14:30:00.000Z",
      findings: [],
      readiness: "READY",
    });
    expect(loadJiraReleaseWork).toHaveBeenCalledWith({
      apiBaseUrl: serviceInput.apiBaseUrl,
      projectKey: "PAY",
      userToken: "jira-user-token",
      versionId: "10001",
    });
    expect(resolveJiraIncomingBlockers).toHaveBeenCalledWith({
      apiBaseUrl: serviceInput.apiBaseUrl,
      releaseWork,
      userToken: "jira-user-token",
    });
    expect(loadLinkedPullRequests).toHaveBeenCalledWith({
      cloudId: "cloud-1",
      releaseWork,
      userToken: "jira-user-token",
    });
  });

  it("runs independent evidence sources concurrently", async () => {
    let resolveBlockers: ((value: JiraIncomingBlockerSnapshot) => void) | undefined;
    let resolvePullRequests: ((value: LinkedPullRequestSnapshot) => void) | undefined;
    const blockerPromise = new Promise<JiraIncomingBlockerSnapshot>((resolve) => {
      resolveBlockers = resolve;
    });
    const pullRequestPromise = new Promise<LinkedPullRequestSnapshot>((resolve) => {
      resolvePullRequests = resolve;
    });
    const resolveJiraIncomingBlockers = vi.fn(async () => blockerPromise);
    const loadLinkedPullRequests = vi.fn(async () => pullRequestPromise);
    const loadAssessment = createReleaseAssessmentService({
      loadJiraReleaseWork: vi.fn(async () => releaseWork),
      loadLinkedPullRequests,
      resolveJiraIncomingBlockers,
    });

    const assessmentPromise = loadAssessment(serviceInput);

    await vi.waitFor(() => {
      expect(resolveJiraIncomingBlockers).toHaveBeenCalledOnce();
      expect(loadLinkedPullRequests).toHaveBeenCalledOnce();
    });
    resolveBlockers?.(emptyBlockers);
    resolvePullRequests?.(mergedPullRequest);

    await expect(assessmentPromise).resolves.toMatchObject({ readiness: "READY" });
  });

  it("marks a rejected secondary source unavailable without exposing its error", async () => {
    const loadAssessment = createReleaseAssessmentService({
      loadJiraReleaseWork: vi.fn(async () => releaseWork),
      loadLinkedPullRequests: vi.fn(async () => ({
        ...mergedPullRequest,
        pullRequests: [
          {
            ...mergedPullRequest.pullRequests[0]!,
            status: "OPEN" as const,
          },
        ],
      })),
      resolveJiraIncomingBlockers: vi.fn(async () => {
        throw new Error("restricted blocker SECRET-22");
      }),
    });

    const assessment = await loadAssessment(serviceInput);

    expect(assessment.readiness).toBe("NEEDS_REVIEW");
    expect(assessment.findings).toHaveLength(1);
    expect(
      assessment.coverage.find((entry) => entry.source === "JIRA_INCOMING_BLOCKERS"),
    ).toMatchObject({
      checkedItemCount: 0,
      status: "UNAVAILABLE",
      summary: "Incoming blocker evidence is unavailable",
    });
    expect(JSON.stringify(assessment)).not.toContain("SECRET-22");
  });

  it("propagates a foundational Jira release failure before starting secondary checks", async () => {
    const error = new AppError("RELEASE_NOT_FOUND", "Jira release not found", 404);
    const resolveJiraIncomingBlockers = vi.fn();
    const loadLinkedPullRequests = vi.fn();
    const loadAssessment = createReleaseAssessmentService({
      loadJiraReleaseWork: vi.fn(async () => {
        throw error;
      }),
      loadLinkedPullRequests,
      resolveJiraIncomingBlockers,
    });

    await expect(loadAssessment(serviceInput)).rejects.toBe(error);
    expect(resolveJiraIncomingBlockers).not.toHaveBeenCalled();
    expect(loadLinkedPullRequests).not.toHaveBeenCalled();
  });
});
