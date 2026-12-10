import type { ReleaseAssessment, ReleaseFinding, SourceCoverage } from "./assessments.js";

interface AssessmentPanelProps {
  assessment: ReleaseAssessment;
  isRefreshing: boolean;
  onRefresh: () => void;
  refreshError: string | undefined;
  stale: boolean;
}

const readinessLabels = {
  BLOCKED: "Blocked",
  NEEDS_REVIEW: "Needs review",
  READY: "Ready",
} as const;

const sourceLabels: Record<SourceCoverage["source"], string> = {
  JIRA_INCOMING_BLOCKERS: "Incoming blockers",
  JIRA_RELEASE_WORK: "Release work",
  JIRA_REQUIRED_VERIFICATION: "Required verification",
  TEAMWORK_GRAPH_DEPLOYMENTS: "Linked deployments",
  TEAMWORK_GRAPH_PULL_REQUESTS: "Linked pull requests",
};

const categoryLabels: Record<ReleaseFinding["category"], string> = {
  INCOMING_BLOCKER: "Incoming blocker",
  LINKED_DEPLOYMENT: "Linked deployment",
  LINKED_PULL_REQUEST: "Linked pull request",
  RELEASE_WORK: "Release work",
  REQUIRED_VERIFICATION: "Required verification",
};

const contactRoleLabels: Record<NonNullable<ReleaseFinding["contact"]>["role"], string> = {
  JIRA_ASSIGNEE: "Jira assignee",
  REQUESTED_REVIEWER: "Requested reviewer",
};

function formatCheckedAt(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function Finding({ finding }: { finding: ReleaseFinding }) {
  return (
    <li className="finding">
      <div className="finding__header">
        <span className={`severity-badge severity-badge--${finding.severity.toLowerCase()}`}>
          {finding.severity === "REVIEW" ? "Review" : finding.severity.toLowerCase()}
        </span>
        <span className="finding__category">{categoryLabels[finding.category]}</span>
      </div>
      <h3>{finding.summary}</h3>
      <dl className="finding__details">
        <div>
          <dt>Suggested contact</dt>
          <dd>
            {finding.contact
              ? `${finding.contact.displayName} · ${contactRoleLabels[finding.contact.role]}`
              : "Unassigned"}
          </dd>
        </div>
        <div>
          <dt>Next action</dt>
          <dd>{finding.nextAction}</dd>
        </div>
      </dl>
      {finding.evidence ? (
        <a className="evidence-link" href={finding.evidence.url} rel="noreferrer" target="_blank">
          Open {finding.evidence.label}
          <span aria-hidden="true"> ↗</span>
        </a>
      ) : null}
    </li>
  );
}

export function AssessmentPanel({
  assessment,
  isRefreshing,
  onRefresh,
  refreshError,
  stale,
}: AssessmentPanelProps) {
  const readinessClass = assessment.readiness.toLowerCase().replace("_", "-");

  return (
    <div className="assessment" aria-live="polite">
      {stale ? (
        <section className="stale-banner" role="alert">
          <div>
            <strong>Assessment may be outdated</strong>
            <p>{refreshError ?? "Conforge could not refresh the latest release evidence."}</p>
          </div>
          <button className="button" type="button" onClick={onRefresh} disabled={isRefreshing}>
            Try refresh again
          </button>
        </section>
      ) : null}

      <section className={`card readiness-card readiness-card--${readinessClass}`}>
        <div>
          <p className="card-label">Current readiness</p>
          <div className="readiness-heading">
            <span className={`readiness-badge readiness-badge--${readinessClass}`}>
              {readinessLabels[assessment.readiness]}
            </span>
            <h2>{assessment.release.name}</h2>
          </div>
          <p className="checked-at">Evidence checked {formatCheckedAt(assessment.checkedAt)}</p>
        </div>
        <button className="button" type="button" onClick={onRefresh} disabled={isRefreshing}>
          {isRefreshing ? "Refreshing…" : "Refresh evidence"}
        </button>
      </section>

      <section className="card coverage-card" aria-labelledby="coverage-title">
        <div className="section-heading">
          <div>
            <p className="card-label">Check coverage</p>
            <h2 id="coverage-title">What Conforge verified</h2>
          </div>
          <span className="coverage-count">
            {assessment.coverage.filter((entry) => entry.status === "COMPLETE").length}/
            {assessment.coverage.length} complete
          </span>
        </div>
        <ul className="coverage-list">
          {assessment.coverage.map((coverage) => (
            <li key={coverage.source} className="coverage-item">
              <div>
                <h3>{sourceLabels[coverage.source]}</h3>
                <p>{coverage.summary}</p>
              </div>
              <span className={`coverage-status coverage-status--${coverage.status.toLowerCase()}`}>
                {coverage.status.toLowerCase()}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card findings-card" aria-labelledby="findings-title">
        <div className="section-heading">
          <div>
            <p className="card-label">Action needed</p>
            <h2 id="findings-title">Readiness findings</h2>
          </div>
          <span className="finding-count">{assessment.findings.length}</span>
        </div>

        {assessment.findings.length > 0 ? (
          <ol className="finding-list">
            {assessment.findings.map((finding) => (
              <Finding key={finding.id} finding={finding} />
            ))}
          </ol>
        ) : (
          <div
            className={`findings-empty ${assessment.readiness === "READY" ? "" : "findings-empty--caution"}`}
          >
            <span aria-hidden="true">{assessment.readiness === "READY" ? "✓" : "!"}</span>
            <div>
              <h3>
                {assessment.readiness === "READY"
                  ? "No actionable findings"
                  : "No verified finding requires action"}
              </h3>
              <p>
                {assessment.readiness === "READY"
                  ? "All visible release checks are complete and no finding currently needs action."
                  : "Review incomplete or unavailable source coverage before making the release decision."}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
