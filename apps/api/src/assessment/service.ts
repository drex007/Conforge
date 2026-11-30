import { evaluateReleaseAssessment, type ReleaseAssessmentResult } from "@conforge/readiness";

import type { ResolveJiraIncomingBlockers } from "../jira/blockers.js";
import type { LoadJiraReleaseWork } from "../jira/release-work.js";
import type { LoadLinkedPullRequests } from "../teamwork-graph/pull-requests.js";

export interface LoadReleaseAssessmentInput {
  apiBaseUrl: string;
  cloudId: string;
  projectKey: string;
  siteUrl: string;
  userToken: string;
  versionId: string;
}

export type LoadReleaseAssessment = (
  input: LoadReleaseAssessmentInput,
) => Promise<ReleaseAssessmentResult>;

export interface ReleaseAssessmentServiceDependencies {
  loadJiraReleaseWork: LoadJiraReleaseWork;
  loadLinkedPullRequests: LoadLinkedPullRequests;
  now?: () => Date;
  resolveJiraIncomingBlockers: ResolveJiraIncomingBlockers;
}

export function createReleaseAssessmentService(
  dependencies: ReleaseAssessmentServiceDependencies,
): LoadReleaseAssessment {
  const now = dependencies.now ?? (() => new Date());

  return async (input) => {
    const releaseWork = await dependencies.loadJiraReleaseWork({
      apiBaseUrl: input.apiBaseUrl,
      projectKey: input.projectKey,
      userToken: input.userToken,
      versionId: input.versionId,
    });
    const [blockerResult, pullRequestResult] = await Promise.allSettled([
      dependencies.resolveJiraIncomingBlockers({
        apiBaseUrl: input.apiBaseUrl,
        releaseWork,
        userToken: input.userToken,
      }),
      dependencies.loadLinkedPullRequests({
        cloudId: input.cloudId,
        releaseWork,
        userToken: input.userToken,
      }),
    ]);

    return evaluateReleaseAssessment({
      checkedAt: now().toISOString(),
      incomingBlockers: blockerResult.status === "fulfilled" ? blockerResult.value : null,
      linkedPullRequests: pullRequestResult.status === "fulfilled" ? pullRequestResult.value : null,
      release: releaseWork.release,
      releaseIssues: releaseWork.issues,
      siteUrl: input.siteUrl,
    });
  };
}
