import { useEffect, useRef, useState, type FormEvent } from "react";

import type { DecisionEvent, OutcomeEvent, OutcomeStatus, ReleaseEvent } from "@conforge/contracts";

import type { ReleaseAssessment } from "./assessments.js";
import {
  ConforgeApiError,
  loadOutcomePreview,
  loadReleaseTimeline,
  recordDecision,
  recordOutcome,
  type OutcomePreview,
  type ReleaseTimeline,
} from "./forge/release-history.js";
import type { ReleaseVersion } from "./releases.js";

const readinessLabels = {
  BLOCKED: "Blocked",
  NEEDS_REVIEW: "Needs review",
  READY: "Ready",
} as const;

const outcomeLabels: Record<OutcomeStatus, string> = {
  ISSUES_OBSERVED: "Issues observed",
  ROLLED_BACK: "Rolled back",
  SUCCEEDED: "Succeeded",
};

const NOTE_LIMIT = 4_000;

type TimelineState =
  | { status: "loading" }
  | { error: Error; status: "error" }
  | { refreshError?: string; status: "ready"; timeline: ReleaseTimeline };

type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { message: string; status: "error" }
  | { message: string; status: "success" };

function formatTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Keeps one request ID per distinct form submission so a retry after a network failure is
 * idempotent, while changed input gets a fresh ID.
 */
function useRequestId() {
  const current = useRef<{ fingerprint: string; id: string } | null>(null);

  return {
    forContent(fingerprint: string): string {
      if (current.current?.fingerprint !== fingerprint) {
        current.current = { fingerprint, id: crypto.randomUUID() };
      }

      return current.current.id;
    },
    reset() {
      current.current = null;
    },
  };
}

function conflictMessage(error: unknown): string | null {
  if (!(error instanceof ConforgeApiError)) {
    return null;
  }

  switch (error.code) {
    case "REVISION_CONFLICT":
    case "SHIP_DECISION_CHANGED":
    case "TIMELINE_COMPLETE":
      return "Someone else updated this release timeline. Your edits are kept — review the latest history, then save again.";
    default:
      return null;
  }
}

function author(event: ReleaseEvent): string {
  return event.author.displayName ?? "A project administrator";
}

function DecisionItem({ event }: { event: DecisionEvent }) {
  return (
    <li className="timeline-item">
      <div className="finding__header">
        <span className={`decision-badge decision-badge--${event.decision.toLowerCase()}`}>
          Decision: {event.decision === "SHIP" ? "Ship" : "Hold"}
        </span>
        <span className="finding__category">
          Assessment at the time: {readinessLabels[event.assessmentStatus]}
        </span>
      </div>
      <p className="timeline-item__text">{event.reason}</p>
      {event.acknowledgedRisk ? (
        <p className="timeline-item__ack">
          Shipped with acknowledged unresolved findings or incomplete evidence.
        </p>
      ) : null}
      <p className="timeline-item__meta">
        {author(event)} · {formatTime(event.createdAt)} · Evidence checked{" "}
        {formatTime(event.assessmentCheckedAt)}
      </p>
    </li>
  );
}

function OutcomeItem({ event }: { event: OutcomeEvent }) {
  return (
    <li className="timeline-item">
      <div className="finding__header">
        <span
          className={`outcome-badge outcome-badge--${event.outcome.toLowerCase().replace("_", "-")}`}
        >
          Outcome: {outcomeLabels[event.outcome]}
        </span>
      </div>
      <dl className="finding__details">
        <div>
          <dt>What happened</dt>
          <dd>{event.observation}</dd>
        </div>
        <div>
          <dt>Lesson</dt>
          <dd>{event.lesson}</dd>
        </div>
      </dl>
      {event.areaTags.length > 0 ? (
        <ul className="tag-list" aria-label="Area tags">
          {event.areaTags.map((tag) => (
            <li key={tag} className="tag">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="timeline-item__meta">
        {author(event)} · {formatTime(event.createdAt)}
      </p>
    </li>
  );
}

interface DecisionFormProps {
  assessment: ReleaseAssessment;
  onAssessmentChanged: () => void;
  onSaved: () => void;
  onTimelineChanged: () => void;
  projectKey: string;
  revision: number;
  versionId: string;
}

export function DecisionForm({
  assessment,
  onAssessmentChanged,
  onSaved,
  onTimelineChanged,
  projectKey,
  revision,
  versionId,
}: DecisionFormProps) {
  const [decision, setDecision] = useState<"SHIP" | "HOLD" | null>(null);
  const [reason, setReason] = useState("");
  // Acknowledgement and confirmation apply only to the assessment they were given for, so a
  // refreshed assessment requires the lead to review and acknowledge again.
  const assessmentKey = `${assessment.checkedAt}:${assessment.readiness}`;
  const [acknowledgedFor, setAcknowledgedFor] = useState<string | null>(null);
  const [confirmingFor, setConfirmingFor] = useState<string | null>(null);
  const acknowledged = acknowledgedFor === assessmentKey;
  const confirming = confirmingFor === assessmentKey;
  const setAcknowledged = (value: boolean) => setAcknowledgedFor(value ? assessmentKey : null);
  const setConfirming = (value: boolean) => setConfirmingFor(value ? assessmentKey : null);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const requestId = useRequestId();
  const acknowledgementRequired = decision === "SHIP" && assessment.readiness !== "READY";
  const unresolved = assessment.findings.length;
  const incompleteSources = assessment.coverage.filter((entry) => entry.status !== "COMPLETE");
  const canReview =
    decision !== null &&
    reason.trim().length > 0 &&
    (!acknowledgementRequired || acknowledged) &&
    save.status !== "saving";

  function review(event: FormEvent): void {
    event.preventDefault();

    if (canReview) {
      setConfirming(true);
    }
  }

  async function confirm(): Promise<void> {
    if (!decision) {
      return;
    }

    const content = {
      acknowledgedRisk: acknowledgementRequired && acknowledged,
      decision,
      expectedAssessmentStatus: assessment.readiness,
      expectedRevision: revision,
      projectKey,
      reason: reason.trim(),
      versionId,
    };

    setSave({ status: "saving" });

    try {
      await recordDecision({
        ...content,
        requestId: requestId.forContent(JSON.stringify(content)),
      });
      requestId.reset();
      setDecision(null);
      setReason("");
      setAcknowledged(false);
      setConfirming(false);
      setSave({
        message: `${decision === "SHIP" ? "Ship" : "Hold"} decision recorded. Jira's release state was not changed.`,
        status: "success",
      });
      onSaved();
    } catch (error) {
      setConfirming(false);
      const conflict = conflictMessage(error);

      if (conflict) {
        setSave({ message: conflict, status: "error" });
        onTimelineChanged();
        return;
      }

      if (
        error instanceof ConforgeApiError &&
        (error.code === "ASSESSMENT_CHANGED" || error.code === "ACKNOWLEDGEMENT_REQUIRED")
      ) {
        setSave({ message: error.message, status: "error" });
        onAssessmentChanged();
        return;
      }

      if (error instanceof ConforgeApiError && error.code === "REQUEST_ID_REUSED") {
        requestId.reset();
      }

      setSave({
        message: errorText(error, "Conforge could not record this decision."),
        status: "error",
      });
    }
  }

  return (
    <form className="record-form" onSubmit={review} aria-labelledby="decision-form-title">
      <h3 id="decision-form-title">Record the team's decision</h3>
      <p className="field-help">
        The decision is your team's call and is stored separately from Conforge's assessment. Notes
        are visible to anyone who can browse this project.
      </p>

      <fieldset className="choice-group">
        <legend>Decision</legend>
        {(["HOLD", "SHIP"] as const).map((choice) => (
          <label key={choice} className="choice">
            <input
              checked={decision === choice}
              name="decision"
              type="radio"
              value={choice}
              onChange={() => {
                setDecision(choice);
                setConfirming(false);
              }}
            />
            {choice === "SHIP" ? "Ship" : "Hold"}
          </label>
        ))}
      </fieldset>

      <div className="field-group">
        <label htmlFor="decision-reason">Reason (required)</label>
        <textarea
          id="decision-reason"
          maxLength={NOTE_LIMIT}
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            setConfirming(false);
          }}
        />
      </div>

      {acknowledgementRequired ? (
        <label className="acknowledgement">
          <input
            checked={acknowledged}
            type="checkbox"
            onChange={(event) => {
              setAcknowledged(event.target.checked);
              setConfirming(false);
            }}
          />
          <span>
            I acknowledge this release is <strong>{readinessLabels[assessment.readiness]}</strong>{" "}
            with {unresolved} unresolved finding{unresolved === 1 ? "" : "s"}
            {incompleteSources.length > 0
              ? ` and incomplete evidence from ${incompleteSources.length} source${incompleteSources.length === 1 ? "" : "s"}`
              : ""}
            , and I still want to record Ship.
          </span>
        </label>
      ) : null}

      {confirming && decision ? (
        <div className="confirm-panel" role="alertdialog" aria-labelledby="decision-confirm-title">
          <h4 id="decision-confirm-title">Confirm against the current assessment</h4>
          <ul>
            <li>
              Current assessment: <strong>{readinessLabels[assessment.readiness]}</strong> (checked{" "}
              {formatTime(assessment.checkedAt)})
            </li>
            <li>
              {unresolved} finding{unresolved === 1 ? "" : "s"};{" "}
              {assessment.coverage.length - incompleteSources.length}/{assessment.coverage.length}{" "}
              sources complete
            </li>
            <li>
              Your decision: <strong>{decision === "SHIP" ? "Ship" : "Hold"}</strong>
            </li>
          </ul>
          <div className="button-row">
            <button className="button button--primary" type="button" onClick={() => void confirm()}>
              Confirm and record
            </button>
            <button className="button" type="button" onClick={() => setConfirming(false)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <button className="button button--primary" type="submit" disabled={!canReview}>
          {save.status === "saving" ? "Recording…" : "Review decision"}
        </button>
      )}

      {save.status === "error" ? (
        <p className="form-message form-message--error" role="alert">
          {save.message}
        </p>
      ) : null}
      {save.status === "success" ? (
        <p className="form-message form-message--success" role="status">
          {save.message}
        </p>
      ) : null}
    </form>
  );
}

interface OutcomeFormProps {
  onSaved: () => void;
  onTimelineChanged: () => void;
  projectKey: string;
  revision: number;
  shipDecisionEventId: string;
  versionId: string;
}

export function OutcomeForm({
  onSaved,
  onTimelineChanged,
  projectKey,
  revision,
  shipDecisionEventId,
  versionId,
}: OutcomeFormProps) {
  const [outcome, setOutcome] = useState<OutcomeStatus | "">("");
  const [observation, setObservation] = useState("");
  const [lesson, setLesson] = useState("");
  const [preview, setPreview] = useState<OutcomePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const requestId = useRequestId();
  const canSave =
    outcome !== "" &&
    observation.trim().length > 0 &&
    lesson.trim().length > 0 &&
    save.status !== "saving";

  useEffect(() => {
    let active = true;

    loadOutcomePreview(projectKey, versionId)
      .then((value) => {
        if (active) {
          setPreview(value);
          setPreviewError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setPreviewError(errorText(error, "Conforge could not preview the area tags."));
        }
      });

    return () => {
      active = false;
    };
  }, [projectKey, versionId]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();

    if (outcome === "" || !canSave) {
      return;
    }

    const content = {
      expectedRevision: revision,
      lesson: lesson.trim(),
      observation: observation.trim(),
      outcome,
      projectKey,
      shipDecisionEventId,
      versionId,
    };

    setSave({ status: "saving" });

    try {
      await recordOutcome({ ...content, requestId: requestId.forContent(JSON.stringify(content)) });
      requestId.reset();
      setSave({
        message: "Outcome recorded. The release timeline is complete.",
        status: "success",
      });
      onSaved();
    } catch (error) {
      const conflict = conflictMessage(error);

      if (conflict) {
        setSave({ message: conflict, status: "error" });
        onTimelineChanged();
        return;
      }

      if (error instanceof ConforgeApiError && error.code === "REQUEST_ID_REUSED") {
        requestId.reset();
      }

      setSave({
        message: errorText(error, "Conforge could not record this outcome."),
        status: "error",
      });
    }
  }

  return (
    <form
      className="record-form"
      onSubmit={(event) => void submit(event)}
      aria-labelledby="outcome-form-title"
    >
      <h3 id="outcome-form-title">Record what happened after rollout</h3>
      <p className="field-help">
        One outcome completes this release's timeline. The observation, lesson, and area tags are
        visible to anyone who can browse this project and appear in reviews of related releases.
      </p>

      <div className="field-group">
        <label htmlFor="outcome-status">Outcome</label>
        <select
          id="outcome-status"
          value={outcome}
          onChange={(event) => setOutcome(event.target.value as OutcomeStatus | "")}
        >
          <option value="">Choose an outcome</option>
          {(Object.keys(outcomeLabels) as OutcomeStatus[]).map((status) => (
            <option key={status} value={status}>
              {outcomeLabels[status]}
            </option>
          ))}
        </select>
      </div>

      <div className="field-group">
        <label htmlFor="outcome-observation">What happened (required)</label>
        <textarea
          id="outcome-observation"
          maxLength={NOTE_LIMIT}
          rows={3}
          value={observation}
          onChange={(event) => setObservation(event.target.value)}
        />
      </div>

      <div className="field-group">
        <label htmlFor="outcome-lesson">Lesson for future releases (required)</label>
        <textarea
          id="outcome-lesson"
          maxLength={NOTE_LIMIT}
          rows={2}
          value={lesson}
          onChange={(event) => setLesson(event.target.value)}
        />
      </div>

      <div className="tag-preview" aria-live="polite">
        <strong>Project-visible area tags saved with this outcome</strong>
        {preview ? (
          preview.areaTags.length > 0 ? (
            <ul className="tag-list" aria-label="Area tags to save">
              {preview.areaTags.map((tag) => (
                <li key={tag} className="tag">
                  {tag}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              No conforge-area-* labels were found on unrestricted release issues, so this lesson
              will not match future releases.
            </p>
          )
        ) : (
          <p>{previewError ?? "Loading area tags…"}</p>
        )}
        <p className="field-help">
          Only labels from release issues without issue-level security are saved.
        </p>
      </div>

      <button className="button button--primary" type="submit" disabled={!canSave}>
        {save.status === "saving" ? "Recording…" : "Record outcome"}
      </button>

      {save.status === "error" ? (
        <p className="form-message form-message--error" role="alert">
          {save.message}
        </p>
      ) : null}
      {save.status === "success" ? (
        <p className="form-message form-message--success" role="status">
          {save.message}
        </p>
      ) : null}
    </form>
  );
}

interface TimelinePanelProps {
  assessment: ReleaseAssessment | null;
  assessmentStale: boolean;
  onAssessmentChanged: () => void;
  projectKey: string;
  version: ReleaseVersion;
}

export function TimelinePanel({
  assessment,
  assessmentStale,
  onAssessmentChanged,
  projectKey,
  version,
}: TimelinePanelProps) {
  const [state, setState] = useState<TimelineState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    loadReleaseTimeline(projectKey, version.id)
      .then((timeline) => {
        if (active) {
          setState({ status: "ready", timeline });
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }

        const failure = error instanceof Error ? error : new Error("Timeline unavailable");
        // Keep an already loaded timeline (and any open form edits) on screen after a failed reload.
        setState((current) =>
          current.status === "ready"
            ? { ...current, refreshError: failure.message }
            : { error: failure, status: "error" },
        );
      });

    return () => {
      active = false;
    };
  }, [attempt, projectKey, version.id]);

  function reload(): void {
    setAttempt((value) => value + 1);
  }

  if (state.status === "loading") {
    return (
      <section className="card timeline-card" aria-live="polite">
        <p className="card-label">Decision history</p>
        <p>Loading the release timeline…</p>
      </section>
    );
  }

  if (state.status === "error") {
    const retryable = !(state.error instanceof ConforgeApiError) || state.error.retryable;

    return (
      <section className="card timeline-card" role="alert">
        <p className="card-label">Decision history</p>
        <h2>Timeline could not be loaded</h2>
        <p>{state.error.message}</p>
        {retryable ? (
          <button className="button" type="button" onClick={reload}>
            Retry timeline
          </button>
        ) : null}
      </section>
    );
  }

  const { timeline } = state;
  const decisions = timeline.events.filter(
    (event): event is DecisionEvent => event.eventType === "DECISION",
  );
  const latestDecision = decisions.at(-1);
  const hasOutcome = timeline.events.some((event) => event.eventType === "OUTCOME");

  return (
    <section className="card timeline-card" aria-labelledby="timeline-title">
      <div className="section-heading">
        <div>
          <p className="card-label">Human decision</p>
          <h2 id="timeline-title">Decision history</h2>
        </div>
        <span className="finding-count">{timeline.events.length}</span>
      </div>

      {state.refreshError ? (
        <div className="stale-banner" role="alert">
          <div>
            <strong>Timeline may be outdated</strong>
            <p>{state.refreshError}</p>
          </div>
          <button className="button" type="button" onClick={reload}>
            Retry timeline
          </button>
        </div>
      ) : null}

      {timeline.events.length > 0 ? (
        <ol className="timeline-list">
          {timeline.events.map((event) =>
            event.eventType === "DECISION" ? (
              <DecisionItem key={event.id} event={event} />
            ) : (
              <OutcomeItem key={event.id} event={event} />
            ),
          )}
        </ol>
      ) : (
        <p className="field-help">No decision has been recorded for this release yet.</p>
      )}

      {timeline.permissions.canRecordDecision ? (
        assessment && !assessmentStale ? (
          <DecisionForm
            key={version.id}
            assessment={assessment}
            onAssessmentChanged={onAssessmentChanged}
            onSaved={reload}
            onTimelineChanged={reload}
            projectKey={projectKey}
            revision={timeline.revision}
            versionId={version.id}
          />
        ) : (
          <p className="form-message">
            Refresh the release evidence before recording a decision so it reflects the current
            assessment.
          </p>
        )
      ) : null}

      {timeline.permissions.canRecordOutcome && latestDecision ? (
        <OutcomeForm
          key={`${version.id}:${latestDecision.id}`}
          onSaved={reload}
          onTimelineChanged={reload}
          projectKey={projectKey}
          revision={timeline.revision}
          shipDecisionEventId={latestDecision.id}
          versionId={version.id}
        />
      ) : null}

      {!hasOutcome &&
      latestDecision?.decision === "SHIP" &&
      !version.released &&
      timeline.permissions.canRecordDecision ? (
        <p className="field-help">
          Mark this version as released in Jira to record what happened after rollout.
        </p>
      ) : null}

      {!timeline.permissions.canRecordDecision && !hasOutcome ? (
        <p className="field-help">
          Only Jira project administrators can record decisions and outcomes. You can still review
          the evidence and history.
        </p>
      ) : null}

      {hasOutcome ? (
        <p className="field-help">An outcome has been recorded, so this timeline is complete.</p>
      ) : null}
    </section>
  );
}
