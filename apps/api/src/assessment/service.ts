import {
  evaluateReleaseAssessment,
  type HistoricalOutcomeEvidence,
  type ReleaseAssessmentResult,
} from "@conforge/readiness";

import type { ResolveJiraIncomingBlockers } from "../jira/blockers.js";
import type { LoadJiraReleaseWork } from "../jira/release-work.js";
import type { ReleaseEventStore, StoredReleaseEvent } from "../release-events/store.js";
import type { LoadLinkedDeployments } from "../teamwork-graph/deployments.js";
import type { LoadLinkedPullRequests } from "../teamwork-graph/pull-requests.js";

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

    return evaluateReleaseAssessment({
      checkedAt: now().toISOString(),
      historicalOutcomes,
      incomingBlockers: blockerResult.status === "fulfilled" ? blockerResult.value : null,
      linkedDeployments: deploymentResult.status === "fulfilled" ? deploymentResult.value : null,
      linkedPullRequests: pullRequestResult.status === "fulfilled" ? pullRequestResult.value : null,
      release: releaseWork.release,
      releaseIssues: releaseWork.issues,
      siteUrl: input.siteUrl,
    });
  };
}
