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

export interface ReadinessFinding {
  category: "RELEASE_WORK" | "REQUIRED_VERIFICATION";
  contact?: {
    accountId?: string;
    displayName: string;
    role: "JIRA_ASSIGNEE";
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
  source: "JIRA_RELEASE_WORK" | "JIRA_REQUIRED_VERIFICATION";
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

export interface DetermineReadinessInput {
  coverage: Array<{ status: CoverageStatus }>;
  findings: Array<{ severity: FindingSeverity }>;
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
  issue: JiraReleaseIssueEvidence,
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
