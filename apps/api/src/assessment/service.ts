import {
  evaluateReleaseAssessment,
  type HistoricalOutcomeEvidence,
  type ReleaseAssessmentResult,
} from "@conforge/readiness";

import type { DevelopmentSummary, LoadDevelopmentSummaries } from "../jira/development-summary.js";
import type { ResolveJiraIncomingBlockers } from "../jira/blockers.js";
import type { LoadJiraReleaseWork } from "../jira/release-work.js";
import type { ReleaseEventStore, StoredReleaseEvent } from "../release-events/store.js";
import type {
  LinkedDeploymentSnapshot,
  LoadLinkedDeployments,
} from "../teamwork-graph/deployments.js";
import type {
  LinkedPullRequest,
  LinkedPullRequestSnapshot,
  LoadLinkedPullRequests,
} from "../teamwork-graph/pull-requests.js";

/** The MVP bounds historical matching to the most recent outcomes in the project. */
export const HISTORICAL_OUTCOME_LOOKUP_LIMIT = 50;

export interface LoadReleaseAssessmentInput {
  apiBaseUrl: string;
  cloudId: string;
  /** Tenant key for stored outcomes; omit to skip historical matching. */
  installationRecordId?: string;
  projectKey: string;
  /** Builds the link back to the original Conforge review for a prior version. */
  reviewUrlForVersion?: (versionId: string) => string;
  siteUrl: string;
  userToken: string;
  versionId: string;
}

export type LoadReleaseAssessment = (
  input: LoadReleaseAssessmentInput,
) => Promise<ReleaseAssessmentResult>;

export interface ReleaseAssessmentServiceDependencies {
  /** Fallback for release issues whose Teamwork Graph evidence could not be loaded. */
  loadDevelopmentSummaries?: LoadDevelopmentSummaries;
  loadJiraReleaseWork: LoadJiraReleaseWork;
  loadLinkedDeployments: LoadLinkedDeployments;
  loadLinkedPullRequests: LoadLinkedPullRequests;
  now?: () => Date;
  onHistoryError?: (error: unknown) => void;
  releaseEvents?: Pick<ReleaseEventStore, "listRecentProjectOutcomes">;
  resolveJiraIncomingBlockers: ResolveJiraIncomingBlockers;
}

const OUTCOMES = new Set(["SUCCEEDED", "ISSUES_OBSERVED", "ROLLED_BACK"]);

function toHistoricalOutcome(
  event: StoredReleaseEvent,
  reviewUrlForVersion: (versionId: string) => string,
): HistoricalOutcomeEvidence | null {
  const { payload } = event;
  const areaTags = payload.areaTags;

  if (
    typeof payload.lesson !== "string" ||
    typeof payload.observation !== "string" ||
    typeof payload.outcome !== "string" ||
    !OUTCOMES.has(payload.outcome) ||
    !Array.isArray(areaTags) ||
    !areaTags.every((tag): tag is string => typeof tag === "string")
  ) {
    return null;
  }

  return {
    areaTags,
    decision: payload.decision === "HOLD" ? "HOLD" : "SHIP",
    lesson: payload.lesson,
    observation: payload.observation,
    originalReviewUrl: reviewUrlForVersion(event.versionId),
    outcome: payload.outcome as HistoricalOutcomeEvidence["outcome"],
    recordedAt: event.createdAt.toISOString(),
    versionId: event.versionId,
    versionName:
      typeof payload.versionName === "string" && payload.versionName.trim().length > 0
        ? payload.versionName
        : `Version ${event.versionId}`,
  };
}

type PullRequestEvidence = LinkedPullRequestSnapshot & { fallbackIssueCount?: number };
type DeploymentEvidence = LinkedDeploymentSnapshot & { fallbackIssueCount?: number };

function developmentPanelPullRequest(
  issue: { id: string; key: string },
  summary: NonNullable<DevelopmentSummary["pullRequests"]>,
  state: NonNullable<DevelopmentSummary["pullRequests"]>["state"] & string,
  siteUrl: string,
): LinkedPullRequest {
  const stateCount = Math.max(summary.stateCount, 1);

  return {
    displayId: null,
    id: `jira-development:${issue.id}`,
    providerName: null,
    releaseIssueIds: [issue.id],
    reviewers: [],
    status: state,
    title:
      stateCount === 1
        ? `Pull request on ${issue.key}`
        : `${stateCount} pull requests on ${issue.key}`,
    // The work item page shows these pull requests in its Development panel.
    url: new URL(`/browse/${encodeURIComponent(issue.key)}`, siteUrl).toString(),
  };
}

/**
 * Uses Jira's development summary for release issues whose linked pull requests Teamwork Graph
 * could not return. An issue counts as verified only when the summary gives a clear answer.
 */
function withPullRequestFallback(
  snapshot: LinkedPullRequestSnapshot,
  summaries: Map<string, DevelopmentSummary>,
  issuesById: Map<string, { id: string; key: string }>,
  siteUrl: string,
): PullRequestEvidence {
  const pullRequests = [...snapshot.pullRequests];
  const stillIncomplete: string[] = [];
  let verified = 0;

  for (const issueId of snapshot.incompleteIssueIds) {
    const summary = summaries.get(issueId)?.pullRequests;
    const issue = issuesById.get(issueId);

    if (!summary || !issue || (summary.count > 0 && !summary.state)) {
      stillIncomplete.push(issueId);
      continue;
    }

    if (summary.count > 0 && summary.state) {
      pullRequests.push(developmentPanelPullRequest(issue, summary, summary.state, siteUrl));
    }

    verified += 1;
  }

  return {
    ...snapshot,
    fallbackIssueCount: verified,
    incompleteIssueCount: snapshot.incompleteIssueCount - verified,
    incompleteIssueIds: stillIncomplete,
    pullRequests,
  };
}

/**
 * Jira's development summary has no per-environment history, so it can only confirm an issue
 * whose deployments all succeeded (or that has none). Any other issue stays unverified.
 */
function withDeploymentFallback(
  snapshot: LinkedDeploymentSnapshot,
  summaries: Map<string, DevelopmentSummary>,
): DeploymentEvidence {
  const stillIncomplete = snapshot.incompleteIssueIds.filter((issueId) => {
    const deployments = summaries.get(issueId)?.deployments;
    return !deployments || deployments.successfulCount !== deployments.count;
  });
  const verified = snapshot.incompleteIssueIds.length - stillIncomplete.length;

  return {
    ...snapshot,
    fallbackIssueCount: verified,
    incompleteIssueCount: snapshot.incompleteIssueCount - verified,
    incompleteIssueIds: stillIncomplete,
  };
}

export function createReleaseAssessmentService(
  dependencies: ReleaseAssessmentServiceDependencies,
): LoadReleaseAssessment {
  const now = dependencies.now ?? (() => new Date());

  async function loadHistory(
    input: LoadReleaseAssessmentInput,
    projectId: string,
    versionId: string,
  ): Promise<HistoricalOutcomeEvidence[] | null> {
    const store = dependencies.releaseEvents;

    if (!store || !input.installationRecordId || !input.reviewUrlForVersion) {
      return [];
    }

    try {
      const events = await store.listRecentProjectOutcomes({
        excludeVersionId: versionId,
        installationRecordId: input.installationRecordId,
        limit: HISTORICAL_OUTCOME_LOOKUP_LIMIT,
        projectId,
      });
      const reviewUrlForVersion = input.reviewUrlForVersion;

      return events
        .map((event) => toHistoricalOutcome(event, reviewUrlForVersion))
        .filter((outcome): outcome is HistoricalOutcomeEvidence => outcome !== null);
    } catch (error) {
      dependencies.onHistoryError?.(error);
      return null;
    }
  }

  return async (input) => {
    const releaseWork = await dependencies.loadJiraReleaseWork({
      apiBaseUrl: input.apiBaseUrl,
      projectKey: input.projectKey,
      userToken: input.userToken,
      versionId: input.versionId,
    });
    const graphInput = {
      cloudId: input.cloudId,
      releaseWork,
      userToken: input.userToken,
    };
    const [blockerResult, pullRequestResult, deploymentResult, historicalOutcomes] =
      await Promise.all([
        dependencies
          .resolveJiraIncomingBlockers({
            apiBaseUrl: input.apiBaseUrl,
            releaseWork,
            userToken: input.userToken,
          })
          .then(
            (value) => ({ status: "fulfilled" as const, value }),
            () => ({ status: "rejected" as const }),
          ),
        dependencies.loadLinkedPullRequests(graphInput).then(
          (value) => ({ status: "fulfilled" as const, value }),
          () => ({ status: "rejected" as const }),
        ),
        dependencies.loadLinkedDeployments(graphInput).then(
          (value) => ({ status: "fulfilled" as const, value }),
          () => ({ status: "rejected" as const }),
        ),
        loadHistory(input, releaseWork.release.projectId, releaseWork.release.id),
      ]);

    let linkedPullRequests: PullRequestEvidence | null =
      pullRequestResult.status === "fulfilled" ? pullRequestResult.value : null;
    let linkedDeployments: DeploymentEvidence | null =
      deploymentResult.status === "fulfilled" ? deploymentResult.value : null;
    const fallbackIssueIds = [
      ...new Set([
        ...(linkedPullRequests?.incompleteIssueIds ?? []),
        ...(linkedDeployments?.incompleteIssueIds ?? []),
      ]),
    ];

    if (fallbackIssueIds.length > 0 && dependencies.loadDevelopmentSummaries) {
      const summaries = await dependencies
        .loadDevelopmentSummaries({
          apiBaseUrl: input.apiBaseUrl,
          issueIds: fallbackIssueIds,
          userToken: input.userToken,
        })
        .catch(() => new Map<string, DevelopmentSummary>());
      const issuesById = new Map(releaseWork.issues.map((issue) => [issue.id, issue]));

      if (linkedPullRequests) {
        linkedPullRequests = withPullRequestFallback(
          linkedPullRequests,
          summaries,
          issuesById,
          input.siteUrl,
        );
      }

      if (linkedDeployments) {
        linkedDeployments = withDeploymentFallback(linkedDeployments, summaries);
      }
    }

    return evaluateReleaseAssessment({
      checkedAt: now().toISOString(),
      historicalOutcomes,
      incomingBlockers: blockerResult.status === "fulfilled" ? blockerResult.value : null,
      linkedDeployments,
      linkedPullRequests,
      release: releaseWork.release,
      releaseIssues: releaseWork.issues,
      siteUrl: input.siteUrl,
    });
  };
}
