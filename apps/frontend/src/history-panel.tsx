import type { ReleaseAssessment } from "./assessments.js";

type HistoricalMatch = ReleaseAssessment["historicalMatches"][number];

const outcomeLabels: Record<HistoricalMatch["outcome"], string> = {
  ISSUES_OBSERVED: "Issues observed",
  ROLLED_BACK: "Rolled back",
  SUCCEEDED: "Succeeded",
};

interface HistoryPanelProps {
  assessment: ReleaseAssessment;
  /** Opens a prior version's review inside Conforge when it is still selectable. */
  onOpenVersion: ((versionId: string) => void) | undefined;
  selectableVersionIds: ReadonlySet<string>;
}

function emptyState(assessment: ReleaseAssessment): { body: string; title: string } {
  if (assessment.historyStatus === "UNAVAILABLE") {
    return {
      body: "Conforge could not read stored rollout outcomes. Current readiness is unaffected; refresh to try again.",
      title: "Past outcomes are unavailable",
    };
  }

  if (assessment.areaTags.length === 0) {
    return {
      body: "Add a conforge-area-<slug> label, such as conforge-area-card-issuance, to release issues so Conforge can match lessons from earlier rollouts.",
      title: "No release area tags",
    };
  }

  return {
    body: `No completed outcome from an earlier version shares ${assessment.areaTags.join(", ")}.`,
    title: "No matching rollout history",
  };
}

export function HistoryPanel({
  assessment,
  onOpenVersion,
  selectableVersionIds,
}: HistoryPanelProps) {
  const matches = assessment.historicalMatches;
  const empty = emptyState(assessment);

  return (
    <section className="card history-card" aria-labelledby="history-title">
      <div className="section-heading">
        <div>
          <p className="card-label">Similar releases</p>
          <h2 id="history-title">What happened last time</h2>
        </div>
        <span className="finding-count">{matches.length}</span>
      </div>
      <p className="field-help">
        Prior observations from releases that share an exact area tag. They prompt review and do not
        change current readiness.
      </p>

      {matches.length > 0 ? (
        <ol className="history-list">
          {matches.map((match) => (
            <li key={match.versionId} className="history-item">
              <div className="finding__header">
                <span
                  className={`outcome-badge outcome-badge--${match.outcome.toLowerCase().replace("_", "-")}`}
                >
                  {outcomeLabels[match.outcome]}
                </span>
                <span className="finding__category">
                  {match.versionName} · Decision: {match.decision === "SHIP" ? "Ship" : "Hold"}
                </span>
              </div>
              <h3>{match.lesson}</h3>
              <dl className="finding__details">
                <div>
                  <dt>What happened</dt>
                  <dd>{match.observation}</dd>
                </div>
                <div>
                  <dt>Shared area</dt>
                  <dd>
                    <ul className="tag-list" aria-label="Shared area tags">
                      {match.sharedAreaTags.map((tag) => (
                        <li key={tag} className="tag">
                          {tag}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              </dl>
              {onOpenVersion && selectableVersionIds.has(match.versionId) ? (
                <button
                  className="button button--link"
                  type="button"
                  onClick={() => onOpenVersion(match.versionId)}
                >
                  Open the {match.versionName} review
                </button>
              ) : (
                <a
                  className="evidence-link"
                  href={match.originalReviewUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open the {match.versionName} review
                  <span aria-hidden="true"> ↗</span>
                </a>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <div className="findings-empty findings-empty--muted">
          <span aria-hidden="true">i</span>
          <div>
            <h3>{empty.title}</h3>
            <p>{empty.body}</p>
          </div>
        </div>
      )}
    </section>
  );
}
