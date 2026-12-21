import { describe, expect, it, vi } from "vitest";

import { createReleaseAssessmentService } from "../../apps/api/src/assessment/service.js";
import { AppError } from "../../apps/api/src/errors/app-error.js";
import type { JiraIncomingBlockerSnapshot } from "../../apps/api/src/jira/blockers.js";
import type { DevelopmentSummary } from "../../apps/api/src/jira/development-summary.js";
import type { JiraReleaseWorkSnapshot } from "../../apps/api/src/jira/release-work.js";
import type { LinkedPullRequestSnapshot } from "../../apps/api/src/teamwork-graph/pull-requests.js";
import type { StoredReleaseEvent } from "../../apps/api/src/release-events/store.js";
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

const emptyDeployments = {
  deployments: [],
  incompleteIssueCount: 0,
  incompleteIssueIds: [],
  queriedIssueCount: 1,
  releaseIssueCount: 1,
};

const emptyBlockers: JiraIncomingBlockerSnapshot = {
  blockers: [],
  uniqueTargetCount: 0,
  unverifiedTargetCount: 0,
};

const mergedPullRequest: LinkedPullRequestSnapshot = {
  incompleteIssueCount: 0,
  incompleteIssueIds: [],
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
      loadLinkedDeployments: vi.fn(async () => emptyDeployments),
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
      loadLinkedDeployments: vi.fn(async () => emptyDeployments),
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
      loadLinkedDeployments: vi.fn(async () => emptyDeployments),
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
      loadLinkedDeployments: vi.fn(async () => emptyDeployments),
      loadLinkedPullRequests,
      resolveJiraIncomingBlockers,
    });

    await expect(loadAssessment(serviceInput)).rejects.toBe(error);
    expect(resolveJiraIncomingBlockers).not.toHaveBeenCalled();
    expect(loadLinkedPullRequests).not.toHaveBeenCalled();
  });

  describe("Jira development summary fallback", () => {
    const graphCouldNotLoad = {
      pullRequests: {
        ...mergedPullRequest,
        incompleteIssueCount: 1,
        incompleteIssueIds: ["30001"],
        pullRequests: [],
      },
      deployments: { ...emptyDeployments, incompleteIssueCount: 1, incompleteIssueIds: ["30001"] },
    };

    function serviceWith(summary: DevelopmentSummary | undefined) {
      const loadDevelopmentSummaries = vi.fn(
        async () => new Map(summary ? [["30001", summary]] : []),
      );
      const loadAssessment = createReleaseAssessmentService({
        loadDevelopmentSummaries,
        loadJiraReleaseWork: vi.fn(async () => releaseWork),
        loadLinkedDeployments: vi.fn(async () => graphCouldNotLoad.deployments),
        loadLinkedPullRequests: vi.fn(async () => graphCouldNotLoad.pullRequests),
        resolveJiraIncomingBlockers: vi.fn(async () => emptyBlockers),
      });
      return { loadAssessment, loadDevelopmentSummaries };
    }

    function coverageOf(
      assessment: Awaited<ReturnType<ReturnType<typeof createReleaseAssessmentService>>>,
      source: string,
    ) {
      return assessment.coverage.find((entry) => entry.source === source);
    }

    it("verifies issues the Graph could not return from Jira's development summary", async () => {
      const { loadAssessment, loadDevelopmentSummaries } = serviceWith({
        deployments: { count: 1, successfulCount: 1 },
        pullRequests: { count: 2, state: "MERGED", stateCount: 2 },
      });

      const assessment = await loadAssessment(serviceInput);

      expect(releaseAssessmentSchema.parse(assessment)).toEqual(assessment);
      expect(loadDevelopmentSummaries).toHaveBeenCalledWith({
        apiBaseUrl: serviceInput.apiBaseUrl,
        issueIds: ["30001"],
        userToken: "jira-user-token",
      });
      expect(assessment.readiness).toBe("READY");
      expect(coverageOf(assessment, "TEAMWORK_GRAPH_PULL_REQUESTS")).toMatchObject({
        status: "COMPLETE",
        summary: expect.stringContaining("checked with Jira's development summary"),
      });
      expect(coverageOf(assessment, "TEAMWORK_GRAPH_DEPLOYMENTS")).toMatchObject({
        status: "COMPLETE",
      });
    });

    it("turns an open pull request into a review finding that links to the work item", async () => {
      const { loadAssessment } = serviceWith({
        deployments: { count: 0, successfulCount: 0 },
        pullRequests: { count: 2, state: "OPEN", stateCount: 1 },
      });

      const assessment = await loadAssessment(serviceInput);

      expect(assessment.readiness).toBe("NEEDS_REVIEW");
      expect(assessment.findings).toEqual([
        expect.objectContaining({
          ruleId: "graph.pull_request.active",
          severity: "REVIEW",
        }),
      ]);
      expect(JSON.stringify(assessment.findings)).toContain(
        "https://conforge-test.atlassian.net/browse/PAY-1",
      );
    });

    it("leaves evidence unverified when the summary cannot settle it", async () => {
      const { loadAssessment } = serviceWith({
        deployments: { count: 2, successfulCount: 1 },
        pullRequests: { count: 1, state: null, stateCount: 1 },
      });

      const assessment = await loadAssessment(serviceInput);

      expect(assessment.readiness).toBe("NEEDS_REVIEW");
      expect(coverageOf(assessment, "TEAMWORK_GRAPH_PULL_REQUESTS")?.status).toBe("INCOMPLETE");
      expect(coverageOf(assessment, "TEAMWORK_GRAPH_DEPLOYMENTS")?.status).toBe("INCOMPLETE");
    });

    it("verifies an issue beyond the Graph scan cap without inconsistent counts", async () => {
      const loadAssessment = createReleaseAssessmentService({
        loadDevelopmentSummaries: vi.fn(
          async () =>
            new Map([
              [
                "30001",
                {
                  deployments: { count: 0, successfulCount: 0 },
                  pullRequests: { count: 1, state: "MERGED" as const, stateCount: 1 },
                },
              ],
            ]),
        ),
        loadJiraReleaseWork: vi.fn(async () => releaseWork),
        loadLinkedDeployments: vi.fn(async () => ({
          ...emptyDeployments,
          incompleteIssueCount: 1,
          incompleteIssueIds: ["30001"],
          queriedIssueCount: 0,
        })),
        loadLinkedPullRequests: vi.fn(async () => ({
          ...mergedPullRequest,
          incompleteIssueCount: 1,
          incompleteIssueIds: ["30001"],
          pullRequests: [],
          queriedIssueCount: 0,
        })),
        resolveJiraIncomingBlockers: vi.fn(async () => emptyBlockers),
      });

      await expect(loadAssessment(serviceInput)).resolves.toMatchObject({ readiness: "READY" });
    });

    it("keeps the Graph result when the summary is unavailable", async () => {
      const { loadAssessment } = serviceWith(undefined);

      const assessment = await loadAssessment(serviceInput);

      expect(coverageOf(assessment, "TEAMWORK_GRAPH_PULL_REQUESTS")?.status).toBe("INCOMPLETE");
      expect(coverageOf(assessment, "TEAMWORK_GRAPH_DEPLOYMENTS")?.status).toBe("INCOMPLETE");
    });
  });
});

describe("release assessment history", () => {
  const releaseWorkWithTag: JiraReleaseWorkSnapshot = {
    ...releaseWork,
    issues: releaseWork.issues.map((issue) => ({
      ...issue,
      labels: [...issue.labels, "conforge-area-card-issuance"],
    })),
  };

  function createService(listRecentProjectOutcomes: () => Promise<StoredReleaseEvent[]>) {
    const onHistoryError = vi.fn();
    const listOutcomes = vi.fn(listRecentProjectOutcomes);
    const service = createReleaseAssessmentService({
      loadJiraReleaseWork: vi.fn(async () => releaseWorkWithTag),
      loadLinkedDeployments: vi.fn(async () => emptyDeployments),
      loadLinkedPullRequests: vi.fn(async () => mergedPullRequest),
      now: () => new Date("2026-12-01T10:00:00.000Z"),
      onHistoryError,
      releaseEvents: { listRecentProjectOutcomes: listOutcomes },
      resolveJiraIncomingBlockers: vi.fn(async () => emptyBlockers),
    });

    return { listOutcomes, onHistoryError, service };
  }

  const historyInput = {
    ...serviceInput,
    installationRecordId: "installation-1",
    reviewUrlForVersion: (versionId: string) =>
      `https://conforge-test.atlassian.net/jira/software/projects/PAY/apps/a/e/versions/${versionId}`,
  };

  it("matches recent project outcomes with shared area tags", async () => {
    const { listOutcomes, service } = createService(async () => [
      {
        authorAccountId: "lead-1",
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        eventType: "OUTCOME",
        id: "4c7b8e0a-7f1b-4f5e-8f55-5b8f5a6f9d21",
        payload: {
          areaTags: ["conforge-area-card-issuance"],
          decision: "SHIP",
          lesson: "Verify the balance with a background provider call.",
          observation: "The provider omitted the card balance.",
          outcome: "ISSUES_OBSERVED",
          shipDecisionEventId: "0b8d7c6e-1a2b-4c3d-9e8f-7a6b5c4d3e2f",
          versionName: "Card Issuance 2.4",
        },
        projectId: "10000",
        requestFingerprint: "x",
        requestId: "2f8e3a1c-4b5d-4e6f-8a9b-0c1d2e3f4a5b",
        revision: 2,
        versionId: "9999",
      },
      {
        authorAccountId: "lead-1",
        createdAt: new Date("2026-11-02T00:00:00.000Z"),
        eventType: "OUTCOME",
        id: "5c7b8e0a-7f1b-4f5e-8f55-5b8f5a6f9d21",
        payload: { malformed: true },
        projectId: "10000",
        requestFingerprint: "y",
        requestId: "3f8e3a1c-4b5d-4e6f-8a9b-0c1d2e3f4a5b",
        revision: 2,
        versionId: "9998",
      },
    ]);

    const assessment = releaseAssessmentSchema.parse(await service(historyInput));

    expect(listOutcomes).toHaveBeenCalledWith({
      excludeVersionId: "10001",
      installationRecordId: "installation-1",
      limit: 50,
      projectId: "10000",
    });
    expect(assessment.historicalMatches).toEqual([
      {
        decision: "SHIP",
        lesson: "Verify the balance with a background provider call.",
        observation: "The provider omitted the card balance.",
        originalReviewUrl:
          "https://conforge-test.atlassian.net/jira/software/projects/PAY/apps/a/e/versions/9999",
        outcome: "ISSUES_OBSERVED",
        sharedAreaTags: ["conforge-area-card-issuance"],
        versionId: "9999",
        versionName: "Card Issuance 2.4",
      },
    ]);
  });

  it("keeps the assessment when stored history cannot be read", async () => {
    const { onHistoryError, service } = createService(async () => {
      throw new Error("database offline");
    });

    const assessment = releaseAssessmentSchema.parse(await service(historyInput));

    expect(assessment.historyStatus).toBe("UNAVAILABLE");
    expect(assessment.readiness).toBe("READY");
    expect(onHistoryError).toHaveBeenCalledOnce();
  });
});
