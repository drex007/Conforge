export type ReadinessStatus = "BLOCKED" | "NEEDS_REVIEW" | "READY";
export type FindingSeverity = "BLOCKING" | "REVIEW" | "ADVISORY";
export type CoverageStatus = "COMPLETE" | "INCOMPLETE" | "UNAVAILABLE";

export interface JiraReleaseIssueEvidence {
  assignee: { accountId?: string; displayName: string } | null;
  id: string;
  key: string;
  labels: string[];
  statusCategoryKey: string;
}

export interface JiraIncomingBlockerEvidence {
  assignee: { accountId?: string; displayName: string } | null;
  id: string;
  key: string;
  statusCategoryKey: string;
}

export type LinkedPullRequestStatus = "DECLINED" | "DRAFT" | "MERGED" | "OPEN" | "UNKNOWN";

export interface LinkedPullRequestEvidence {
  id: string;
  jiraAssignee?: { accountId?: string; displayName: string };
  reviewers: Array<{
    approvalStatus: "APPROVED" | "NEEDSWORK" | "UNAPPROVED";
    displayName: string;
  }>;
  status: LinkedPullRequestStatus;
  title: string;
  url: string | null;
}

export type LinkedDeploymentState =
  "CANCELLED" | "FAILED" | "IN_PROGRESS" | "PENDING" | "ROLLED_BACK" | "SUCCESSFUL" | "UNKNOWN";

export interface LinkedDeploymentEvidence {
  /** Identifies one pipeline and environment; the latest deployment per key is evaluated. */
  environmentKey: string;
  environmentName: string;
  environmentType: "DEVELOPMENT" | "PRODUCTION" | "STAGING" | "TESTING" | "UNMAPPED";
  id: string;
  lastUpdatedAt: string | null;
  name: string;
  sequenceNumber: number | null;
  state: LinkedDeploymentState;
  url: string | null;
}

export interface EvaluateLinkedDeploymentRulesInput {
  deployments: LinkedDeploymentEvidence[];
  /** Release issues whose evidence came from Jira's development summary instead of the Graph. */
  fallbackIssueCount?: number;
  incompleteIssueCount: number;
  queriedIssueCount: number;
  releaseIssueCount: number;
}

export interface ReadinessFinding {
  category:
    | "RELEASE_WORK"
    | "INCOMING_BLOCKER"
    | "REQUIRED_VERIFICATION"
    | "LINKED_PULL_REQUEST"
    | "LINKED_DEPLOYMENT";
  contact?: {
    accountId?: string;
    displayName: string;
    role: "JIRA_ASSIGNEE" | "REQUESTED_REVIEWER";
  };
  evidence?: {
    label: string;
    url: string;
  };
  id: string;
  nextAction: string;
  ruleId: string;
  severity: FindingSeverity;
  summary: string;
}

export interface SourceCoverage {
  checkedItemCount: number;
  source:
    | "JIRA_RELEASE_WORK"
    | "JIRA_INCOMING_BLOCKERS"
    | "JIRA_REQUIRED_VERIFICATION"
    | "TEAMWORK_GRAPH_PULL_REQUESTS"
    | "TEAMWORK_GRAPH_DEPLOYMENTS";
  status: CoverageStatus;
  summary: string;
}

export interface JiraReleaseRuleResult {
  coverage: SourceCoverage[];
  findings: ReadinessFinding[];
}

export interface EvaluateJiraReleaseRulesInput {
  issues: JiraReleaseIssueEvidence[];
  siteUrl: string;
}

export interface EvaluateJiraIncomingBlockerRulesInput {
  blockers: JiraIncomingBlockerEvidence[];
  siteUrl: string;
  uniqueTargetCount: number;
  unverifiedTargetCount: number;
}

export interface EvaluateLinkedPullRequestRulesInput {
  /** Release issues whose evidence came from Jira's development summary instead of the Graph. */
  fallbackIssueCount?: number;
  incompleteIssueCount: number;
  pullRequests: LinkedPullRequestEvidence[];
  queriedIssueCount: number;
  releaseIssueCount: number;
}

export interface DetermineReadinessInput {
  coverage: Array<{ status: CoverageStatus }>;
  findings: Array<{ severity: FindingSeverity }>;
}

export type LinkedPullRequestAssessmentInput = Omit<
  EvaluateLinkedPullRequestRulesInput,
  "pullRequests"
> & {
  pullRequests: Array<
    Omit<LinkedPullRequestEvidence, "jiraAssignee"> & { releaseIssueIds: string[] }
  >;
};

export interface ReleaseVersionEvidence {
  archived: boolean;
  id: string;
  name: string;
  projectId: string;
  projectKey: string;
  releaseDate: string | null;
  released: boolean;
}

export type EvaluateReleaseAssessmentInput = {
  checkedAt: string;
  /** Prior project outcomes, or null when stored history could not be read. */
  historicalOutcomes?: HistoricalOutcomeEvidence[] | null;
  incomingBlockers: Omit<EvaluateJiraIncomingBlockerRulesInput, "siteUrl"> | null;
  /** Deployments linked to release issues, or null when the source is unavailable. */
  linkedDeployments: EvaluateLinkedDeploymentRulesInput | null;
  linkedPullRequests: LinkedPullRequestAssessmentInput | null;
  release: ReleaseVersionEvidence;
  releaseIssues: JiraReleaseIssueEvidence[];
  siteUrl: string;
};

export type OutcomeStatus = "SUCCEEDED" | "ISSUES_OBSERVED" | "ROLLED_BACK";
export type HistoryStatus = "AVAILABLE" | "UNAVAILABLE";

/** A completed rollout outcome from an earlier version of the same project. */
export interface HistoricalOutcomeEvidence {
  areaTags: string[];
  decision: "SHIP" | "HOLD";
  lesson: string;
  observation: string;
  originalReviewUrl: string;
  outcome: OutcomeStatus;
  recordedAt: string;
  versionId: string;
  versionName: string;
}

export interface HistoricalMatch {
  decision: "SHIP" | "HOLD";
  lesson: string;
  observation: string;
  originalReviewUrl: string;
  outcome: OutcomeStatus;
  sharedAreaTags: string[];
  versionId: string;
  versionName: string;
}

export interface ReleaseAssessmentResult {
  areaTags: string[];
  checkedAt: string;
  coverage: SourceCoverage[];
  findings: ReadinessFinding[];
  historicalMatches: HistoricalMatch[];
  historyStatus: HistoryStatus;
  readiness: ReadinessStatus;
  release: ReleaseVersionEvidence;
}

const REQUIRED_LABEL = "conforge-required";
const DONE_STATUS_CATEGORY = "done";

const severityRank: Record<FindingSeverity, number> = {
  BLOCKING: 0,
  REVIEW: 1,
  ADVISORY: 2,
};

function issueCountSummary(count: number, description: string): string {
  return `${count} ${description}${count === 1 ? "" : "s"} checked`;
}

function parseSiteUrl(siteUrl: string): URL {
  const url = new URL(siteUrl);

  if (url.protocol !== "https:") {
    throw new TypeError("Jira evidence URLs must use HTTPS");
  }

  return url;
}

function evidenceUrl(siteUrl: URL, issueKey: string): string {
  return new URL(`/browse/${encodeURIComponent(issueKey)}`, siteUrl).toString();
}

function issueDetails(
  issue: {
    assignee: { accountId?: string; displayName: string } | null;
    key: string;
  },
  siteUrl: URL,
): Pick<ReadinessFinding, "contact" | "evidence"> {
  return {
    ...(issue.assignee
      ? {
          contact: {
            ...(issue.assignee.accountId ? { accountId: issue.assignee.accountId } : {}),
            displayName: issue.assignee.displayName,
            role: "JIRA_ASSIGNEE" as const,
          },
        }
      : {}),
    evidence: {
      label: issue.key,
      url: evidenceUrl(siteUrl, issue.key),
    },
  };
}

function blockerCoverageSummary(verifiedCount: number, unverifiedCount: number): string {
  if (unverifiedCount > 0) {
    return `${verifiedCount} incoming blocker target${verifiedCount === 1 ? "" : "s"} verified; ${unverifiedCount} could not be verified`;
  }

  if (verifiedCount === 0) {
    return "No incoming blocker links found";
  }

  return `${verifiedCount} incoming blocker target${verifiedCount === 1 ? "" : "s"} verified`;
}

function fallbackSuffix(fallbackIssueCount: number | undefined): string {
  if (!fallbackIssueCount) {
    return "";
  }

  return `; ${fallbackIssueCount} release issue${fallbackIssueCount === 1 ? "" : "s"} checked with Jira's development summary`;
}

function assertFallbackCount(fallbackIssueCount: number | undefined, releaseIssueCount: number) {
  if (
    fallbackIssueCount !== undefined &&
    (!Number.isInteger(fallbackIssueCount) ||
      fallbackIssueCount < 0 ||
      fallbackIssueCount > releaseIssueCount)
  ) {
    throw new TypeError("Fallback evidence counts are inconsistent");
  }
}

function pullRequestCoverageSummary(
  pullRequestCount: number,
  incompleteIssueCount: number,
): string {
  if (incompleteIssueCount > 0) {
    return `${pullRequestCount} linked pull request${pullRequestCount === 1 ? "" : "s"} found; evidence incomplete for ${incompleteIssueCount} release issue${incompleteIssueCount === 1 ? "" : "s"}`;
  }

  if (pullRequestCount === 0) {
    return "No linked pull requests found";
  }

  return `${pullRequestCount} linked pull request${pullRequestCount === 1 ? "" : "s"} checked`;
}

function pullRequestEvidence(
  pullRequest: LinkedPullRequestEvidence,
): Pick<ReadinessFinding, "evidence"> {
  if (!pullRequest.url) {
    return {};
  }

  const url = new URL(pullRequest.url);

  if (url.protocol !== "https:") {
    throw new TypeError("Pull request evidence URLs must use HTTPS");
  }

  return { evidence: { label: pullRequest.title, url: url.toString() } };
}

function pullRequestContact(
  pullRequest: LinkedPullRequestEvidence,
): Pick<ReadinessFinding, "contact"> {
  const reviewer = pullRequest.reviewers.find(
    (candidate) => candidate.approvalStatus !== "APPROVED",
  );

  if (reviewer) {
    return {
      contact: {
        displayName: reviewer.displayName,
        role: "REQUESTED_REVIEWER",
      },
    };
  }

  const assignee = pullRequest.jiraAssignee;

  return assignee
    ? {
        contact: {
          ...(assignee.accountId ? { accountId: assignee.accountId } : {}),
          displayName: assignee.displayName,
          role: "JIRA_ASSIGNEE",
        },
      }
    : {};
}

function isDone(issue: JiraReleaseIssueEvidence): boolean {
  return issue.statusCategoryKey.toLowerCase() === DONE_STATUS_CATEGORY;
}

function compareFindings(left: ReadinessFinding, right: ReadinessFinding): number {
  return (
    severityRank[left.severity] - severityRank[right.severity] || left.id.localeCompare(right.id)
  );
}

export function evaluateJiraReleaseRules(
  input: EvaluateJiraReleaseRulesInput,
): JiraReleaseRuleResult {
  const siteUrl = parseSiteUrl(input.siteUrl);
  const findings: ReadinessFinding[] = [];
  const requiredIssues = input.issues.filter((issue) => issue.labels.includes(REQUIRED_LABEL));

  if (input.issues.length === 0) {
    findings.push({
      category: "RELEASE_WORK",
      id: "jira.release_work.empty",
      nextAction: "Add the work planned for this release to the selected Jira version.",
      ruleId: "jira.release_work.empty",
      severity: "REVIEW",
      summary: "No visible Jira work was found for this release.",
    });
  }

  for (const issue of input.issues) {
    if (isDone(issue) || issue.labels.includes(REQUIRED_LABEL)) {
      continue;
    }

    findings.push({
      category: "RELEASE_WORK",
      ...issueDetails(issue, siteUrl),
      id: `jira.release_work.incomplete:${issue.id}`,
      nextAction: `Review ${issue.key} and complete it or confirm that it does not prevent release.`,
      ruleId: "jira.release_work.incomplete",
      severity: "REVIEW",
      summary: `${issue.key} is not in Jira's Done status category.`,
    });
  }

  if (requiredIssues.length === 0) {
    findings.push({
      category: "REQUIRED_VERIFICATION",
      id: "jira.required_verification.missing",
      nextAction: `Add the ${REQUIRED_LABEL} label to at least one verification issue in this release.`,
      ruleId: "jira.required_verification.missing",
      severity: "REVIEW",
      summary: "No visible required verification was defined for this release.",
    });
  }

  for (const issue of requiredIssues) {
    if (isDone(issue)) {
      continue;
    }

    findings.push({
      category: "REQUIRED_VERIFICATION",
      ...issueDetails(issue, siteUrl),
      id: `jira.required_verification.incomplete:${issue.id}`,
      nextAction: `Complete the required verification in ${issue.key} before releasing.`,
      ruleId: "jira.required_verification.incomplete",
      severity: "BLOCKING",
      summary: `Required verification ${issue.key} is not complete.`,
    });
  }

  return {
    coverage: [
      {
        checkedItemCount: input.issues.length,
        source: "JIRA_RELEASE_WORK",
        status: "COMPLETE",
        summary: issueCountSummary(input.issues.length, "release issue"),
      },
      {
        checkedItemCount: requiredIssues.length,
        source: "JIRA_REQUIRED_VERIFICATION",
        status: "COMPLETE",
        summary: issueCountSummary(requiredIssues.length, "required verification"),
      },
    ],
    findings: findings.sort(compareFindings),
  };
}

export function evaluateJiraIncomingBlockerRules(
  input: EvaluateJiraIncomingBlockerRulesInput,
): JiraReleaseRuleResult {
  const siteUrl = parseSiteUrl(input.siteUrl);
  const blockerIds = new Set(input.blockers.map((blocker) => blocker.id));

  if (
    blockerIds.size !== input.blockers.length ||
    input.uniqueTargetCount !== input.blockers.length + input.unverifiedTargetCount ||
    input.uniqueTargetCount < 0 ||
    input.unverifiedTargetCount < 0 ||
    !Number.isInteger(input.uniqueTargetCount) ||
    !Number.isInteger(input.unverifiedTargetCount)
  ) {
    throw new TypeError("Incoming blocker evidence counts are inconsistent");
  }

  const findings: ReadinessFinding[] = input.blockers
    .filter((blocker) => blocker.statusCategoryKey.toLowerCase() !== DONE_STATUS_CATEGORY)
    .map((blocker) => ({
      category: "INCOMING_BLOCKER",
      ...issueDetails(blocker, siteUrl),
      id: `jira.incoming_blocker.open:${blocker.id}`,
      nextAction: `Resolve ${blocker.key} or remove the blocking relationship before releasing.`,
      ruleId: "jira.incoming_blocker.open",
      severity: "BLOCKING",
      summary: `${blocker.key} is blocking this release and is not complete.`,
    }));

  return {
    coverage: [
      {
        checkedItemCount: input.blockers.length,
        source: "JIRA_INCOMING_BLOCKERS",
        status: input.unverifiedTargetCount > 0 ? "INCOMPLETE" : "COMPLETE",
        summary: blockerCoverageSummary(input.blockers.length, input.unverifiedTargetCount),
      },
    ],
    findings: findings.sort(compareFindings),
  };
}

export function evaluateLinkedPullRequestRules(
  input: EvaluateLinkedPullRequestRulesInput,
): JiraReleaseRuleResult {
  const pullRequestIds = new Set(input.pullRequests.map((pullRequest) => pullRequest.id));

  if (
    pullRequestIds.size !== input.pullRequests.length ||
    !Number.isInteger(input.incompleteIssueCount) ||
    !Number.isInteger(input.queriedIssueCount) ||
    !Number.isInteger(input.releaseIssueCount) ||
    input.incompleteIssueCount < 0 ||
    input.queriedIssueCount < 0 ||
    input.releaseIssueCount < 0 ||
    input.queriedIssueCount > input.releaseIssueCount ||
    input.incompleteIssueCount > input.releaseIssueCount ||
    input.incompleteIssueCount + (input.fallbackIssueCount ?? 0) <
      input.releaseIssueCount - input.queriedIssueCount
  ) {
    throw new TypeError("Linked pull request evidence counts are inconsistent");
  }

  assertFallbackCount(input.fallbackIssueCount, input.releaseIssueCount);

  const activeStatuses = new Set<LinkedPullRequestStatus>(["DRAFT", "OPEN", "UNKNOWN"]);
  const findings: ReadinessFinding[] = input.pullRequests
    .filter((pullRequest) => activeStatuses.has(pullRequest.status))
    .map((pullRequest) => ({
      category: "LINKED_PULL_REQUEST",
      ...pullRequestContact(pullRequest),
      ...pullRequestEvidence(pullRequest),
      id: `graph.pull_request.review:${pullRequest.id}`,
      nextAction:
        pullRequest.status === "UNKNOWN"
          ? `Verify the current state of ${pullRequest.title} before releasing.`
          : `Review or close ${pullRequest.title} before releasing.`,
      ruleId: "graph.pull_request.active",
      severity: "REVIEW",
      summary:
        pullRequest.status === "UNKNOWN"
          ? `${pullRequest.title} has an unknown pull request state.`
          : `${pullRequest.title} is ${pullRequest.status.toLowerCase()}.`,
    }));

  return {
    coverage: [
      {
        checkedItemCount: input.pullRequests.length,
        source: "TEAMWORK_GRAPH_PULL_REQUESTS",
        status: input.incompleteIssueCount > 0 ? "INCOMPLETE" : "COMPLETE",
        summary:
          pullRequestCoverageSummary(input.pullRequests.length, input.incompleteIssueCount) +
          fallbackSuffix(input.fallbackIssueCount),
      },
    ],
    findings: findings.sort(compareFindings),
  };
}

const unavailableSummaries = {
  JIRA_INCOMING_BLOCKERS: "Incoming blocker evidence is unavailable",
  TEAMWORK_GRAPH_DEPLOYMENTS: "Linked deployment evidence is unavailable",
  TEAMWORK_GRAPH_PULL_REQUESTS: "Linked pull request evidence is unavailable",
} as const;

function unavailableCoverage(source: keyof typeof unavailableSummaries): SourceCoverage {
  return {
    checkedItemCount: 0,
    source,
    status: "UNAVAILABLE",
    summary: unavailableSummaries[source],
  };
}

const FAILED_DEPLOYMENT_STATES = new Set<LinkedDeploymentState>(["FAILED", "ROLLED_BACK"]);

function deploymentTime(deployment: LinkedDeploymentEvidence): number {
  const time = deployment.lastUpdatedAt ? Date.parse(deployment.lastUpdatedAt) : Number.NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** Orders deployments from newest to oldest within one pipeline and environment. */
function compareDeploymentsNewestFirst(
  left: LinkedDeploymentEvidence,
  right: LinkedDeploymentEvidence,
): number {
  return (
    deploymentTime(right) - deploymentTime(left) ||
    (right.sequenceNumber ?? -1) - (left.sequenceNumber ?? -1) ||
    right.id.localeCompare(left.id)
  );
}

function deploymentCoverageSummary(
  count: number,
  incompleteIssueCount: number,
  latestProduction: LinkedDeploymentEvidence | undefined,
): string {
  const deployments = `${count} linked deployment${count === 1 ? "" : "s"}`;

  if (incompleteIssueCount > 0) {
    return `${deployments} found; evidence incomplete for ${incompleteIssueCount} release issue${incompleteIssueCount === 1 ? "" : "s"}`;
  }

  if (count === 0) {
    return "No linked deployments found";
  }

  return latestProduction
    ? `${deployments} checked; latest production deployment ${latestProduction.state.toLowerCase().replace("_", " ")}`
    : `${deployments} checked; none to production`;
}

/**
 * Evaluates the latest deployment for each pipeline and environment. A latest deployment outside
 * development that failed or was rolled back needs review; deployment history alone never blocks.
 */
export function evaluateLinkedDeploymentRules(
  input: EvaluateLinkedDeploymentRulesInput,
): JiraReleaseRuleResult {
  if (
    new Set(input.deployments.map((deployment) => deployment.id)).size !==
      input.deployments.length ||
    !Number.isInteger(input.incompleteIssueCount) ||
    input.incompleteIssueCount < 0 ||
    input.incompleteIssueCount > input.releaseIssueCount ||
    input.queriedIssueCount > input.releaseIssueCount
  ) {
    throw new TypeError("Linked deployment evidence counts are inconsistent");
  }

  assertFallbackCount(input.fallbackIssueCount, input.releaseIssueCount);

  const latestByEnvironment = new Map<string, LinkedDeploymentEvidence>();

  for (const deployment of [...input.deployments].sort(compareDeploymentsNewestFirst)) {
    if (!latestByEnvironment.has(deployment.environmentKey)) {
      latestByEnvironment.set(deployment.environmentKey, deployment);
    }
  }

  const latest = [...latestByEnvironment.values()];
  const findings: ReadinessFinding[] = latest
    .filter(
      (deployment) =>
        deployment.environmentType !== "DEVELOPMENT" &&
        FAILED_DEPLOYMENT_STATES.has(deployment.state),
    )
    .map((deployment) => {
      const outcome = deployment.state === "FAILED" ? "failed" : "was rolled back";
      let evidence: ReadinessFinding["evidence"];

      if (deployment.url && new URL(deployment.url).protocol === "https:") {
        evidence = { label: deployment.name, url: new URL(deployment.url).toString() };
      }

      return {
        category: "LINKED_DEPLOYMENT" as const,
        ...(evidence ? { evidence } : {}),
        id: `graph.deployment.failed:${deployment.id}`,
        nextAction: `Check why the ${deployment.environmentName} deployment ${outcome}, then redeploy or confirm the release does not depend on it.`,
        ruleId: "graph.deployment.failed",
        severity: "REVIEW" as const,
        summary: `The latest ${deployment.environmentName} deployment, ${deployment.name}, ${outcome}.`,
      };
    });
  const latestProduction = latest
    .filter((deployment) => deployment.environmentType === "PRODUCTION")
    .sort(compareDeploymentsNewestFirst)[0];

  return {
    coverage: [
      {
        checkedItemCount: input.deployments.length,
        source: "TEAMWORK_GRAPH_DEPLOYMENTS",
        status: input.incompleteIssueCount > 0 ? "INCOMPLETE" : "COMPLETE",
        summary:
          deploymentCoverageSummary(
            input.deployments.length,
            input.incompleteIssueCount,
            latestProduction,
          ) + fallbackSuffix(input.fallbackIssueCount),
      },
    ],
    findings: findings.sort(compareFindings),
  };
}

function coverageFor(
  result: JiraReleaseRuleResult,
  source: SourceCoverage["source"],
): SourceCoverage {
  const coverage = result.coverage.find((entry) => entry.source === source);

  if (!coverage) {
    throw new Error(`Readiness rules did not return coverage for ${source}`);
  }

  return coverage;
}

export function evaluateReleaseAssessment(
  input: EvaluateReleaseAssessmentInput,
): ReleaseAssessmentResult {
  const jiraResult = evaluateJiraReleaseRules({
    issues: input.releaseIssues,
    siteUrl: input.siteUrl,
  });
  const blockerResult = input.incomingBlockers
    ? evaluateJiraIncomingBlockerRules({ ...input.incomingBlockers, siteUrl: input.siteUrl })
    : null;
  const releaseIssuesById = new Map(input.releaseIssues.map((issue) => [issue.id, issue]));
  const pullRequestResult = input.linkedPullRequests
    ? evaluateLinkedPullRequestRules({
        ...input.linkedPullRequests,
        pullRequests: input.linkedPullRequests.pullRequests.map(
          ({ releaseIssueIds, ...pullRequest }) => {
            const jiraAssignee = releaseIssueIds
              .map((issueId) => releaseIssuesById.get(issueId)?.assignee)
              .find((assignee) => assignee != null);

            return {
              ...pullRequest,
              ...(jiraAssignee ? { jiraAssignee } : {}),
            };
          },
        ),
      })
    : null;
  const deploymentResult = input.linkedDeployments
    ? evaluateLinkedDeploymentRules(input.linkedDeployments)
    : null;
  const coverage = [
    coverageFor(jiraResult, "JIRA_RELEASE_WORK"),
    blockerResult
      ? coverageFor(blockerResult, "JIRA_INCOMING_BLOCKERS")
      : unavailableCoverage("JIRA_INCOMING_BLOCKERS"),
    coverageFor(jiraResult, "JIRA_REQUIRED_VERIFICATION"),
    pullRequestResult
      ? coverageFor(pullRequestResult, "TEAMWORK_GRAPH_PULL_REQUESTS")
      : unavailableCoverage("TEAMWORK_GRAPH_PULL_REQUESTS"),
    deploymentResult
      ? coverageFor(deploymentResult, "TEAMWORK_GRAPH_DEPLOYMENTS")
      : unavailableCoverage("TEAMWORK_GRAPH_DEPLOYMENTS"),
  ];
  const findings = [
    ...jiraResult.findings,
    ...(blockerResult?.findings ?? []),
    ...(pullRequestResult?.findings ?? []),
    ...(deploymentResult?.findings ?? []),
  ].sort(compareFindings);

  const areaTags = [
    ...new Set(input.releaseIssues.flatMap((issue) => issue.labels.filter(isAreaTag))),
  ].sort();
  const historicalOutcomes = input.historicalOutcomes === undefined ? [] : input.historicalOutcomes;

  return {
    areaTags,
    checkedAt: input.checkedAt,
    coverage,
    findings,
    // Past outcomes are advisory: they are reported beside readiness and never change it.
    historicalMatches: historicalOutcomes
      ? matchHistoricalOutcomes({
          currentAreaTags: areaTags,
          currentVersionId: input.release.id,
          outcomes: historicalOutcomes,
        })
      : [],
    historyStatus: historicalOutcomes ? "AVAILABLE" : "UNAVAILABLE",
    readiness: determineReadiness({ coverage, findings }),
    release: input.release,
  };
}

export function determineReadiness(input: DetermineReadinessInput): ReadinessStatus {
  if (input.findings.some((finding) => finding.severity === "BLOCKING")) {
    return "BLOCKED";
  }

  if (
    input.findings.length > 0 ||
    input.coverage.some((coverage) => coverage.status !== "COMPLETE")
  ) {
    return "NEEDS_REVIEW";
  }

  return "READY";
}

const AREA_TAG_PATTERN = /^conforge-area-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isAreaTag(label: string): boolean {
  return label.length <= 255 && AREA_TAG_PATTERN.test(label);
}

/**
 * Collects `conforge-area-<slug>` labels that are safe to store in project-visible history: only
 * labels from visible release issues that Jira confirms have no issue-level security.
 */
export function collectProjectVisibleAreaTags(
  issues: Array<{ hasIssueSecurity: boolean; labels: string[] }>,
): string[] {
  const tags = new Set<string>();

  for (const issue of issues) {
    if (issue.hasIssueSecurity) {
      continue;
    }

    for (const label of issue.labels) {
      if (isAreaTag(label)) {
        tags.add(label);
      }
    }
  }

  return [...tags].sort();
}

export const MAX_HISTORICAL_MATCHES = 3;

export interface MatchHistoricalOutcomesInput {
  currentAreaTags: string[];
  currentVersionId: string;
  limit?: number;
  outcomes: HistoricalOutcomeEvidence[];
}

/**
 * Exact-tag matching so a reviewer can reproduce why a lesson appeared: rank prior outcomes by
 * the number of shared `conforge-area-*` tags, then by the most recent outcome.
 */
export function matchHistoricalOutcomes(input: MatchHistoricalOutcomesInput): HistoricalMatch[] {
  const current = new Set(input.currentAreaTags.filter(isAreaTag));

  if (current.size === 0) {
    return [];
  }

  return input.outcomes
    .filter((outcome) => outcome.versionId !== input.currentVersionId)
    .map((outcome) => ({
      outcome,
      shared: [...new Set(outcome.areaTags)].filter((tag) => current.has(tag)).sort(),
    }))
    .filter((candidate) => candidate.shared.length > 0)
    .sort(
      (left, right) =>
        right.shared.length - left.shared.length ||
        Date.parse(right.outcome.recordedAt) - Date.parse(left.outcome.recordedAt) ||
        left.outcome.versionId.localeCompare(right.outcome.versionId),
    )
    .slice(0, input.limit ?? MAX_HISTORICAL_MATCHES)
    .map(({ outcome, shared }) => ({
      decision: outcome.decision,
      lesson: outcome.lesson,
      observation: outcome.observation,
      originalReviewUrl: outcome.originalReviewUrl,
      outcome: outcome.outcome,
      sharedAreaTags: shared,
      versionId: outcome.versionId,
      versionName: outcome.versionName,
    }));
}
