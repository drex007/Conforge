import { useEffect, useMemo, useRef, useState } from "react";

import { AskConforge } from "./ask-conforge.js";
import { AssessmentPanel } from "./assessment-panel.js";
import type { ReleaseAssessment } from "./assessments.js";
import { loadForgeShell, loadReleaseAssessment, type ForgeShellData } from "./forge/client.js";
import { HistoryPanel } from "./history-panel.js";
import { selectDefaultVersion, selectableVersions, type ReleaseVersion } from "./releases.js";
import { createReleaseRouter, type ReleaseRouter } from "./routing.js";
import { TimelinePanel } from "./timeline-panel.js";

type ShellState =
  | { status: "loading" }
  | { message: string; status: "error" }
  | { data: ForgeShellData; status: "ready" };

type AssessmentState =
  | { status: "idle" }
  | { status: "loading"; versionId: string }
  | { message: string; status: "error"; versionId: string }
  | {
      assessment: ReleaseAssessment;
      isRefreshing: boolean;
      refreshError?: string;
      stale: boolean;
      status: "ready";
    };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Conforge could not be initialized";
}

function formatReleaseDate(date: string | null): string {
  if (!date) {
    return "No release date";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function optionLabel(version: ReleaseVersion): string {
  const lifecycle = version.released ? "Released" : "Unreleased";
  return `${version.name} — ${formatReleaseDate(version.releaseDate)} · ${lifecycle}`;
}

export function App() {
  const [state, setState] = useState<ShellState>({ status: "loading" });
  const [assessmentState, setAssessmentState] = useState<AssessmentState>({ status: "idle" });
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [assessmentAttempt, setAssessmentAttempt] = useState(0);
  const router = useRef<ReleaseRouter | null>(null);

  useEffect(() => {
    let active = true;

    Promise.all([loadForgeShell(), router.current ?? createReleaseRouter()])
      .then(([data, releaseRouter]) => {
        if (active) {
          router.current = releaseRouter;
          // A deep-linked version is honoured only if it is a selectable version of this project;
          // the server validates the project and version again on every request.
          const linkedVersion = selectableVersions(data.versions).find(
            (version) => version.id === releaseRouter.initialVersionId,
          );
          const defaultVersionId =
            linkedVersion?.id ?? selectDefaultVersion(data.versions)?.id ?? null;
          setSelectedVersionId(defaultVersionId);
          setAssessmentState(
            defaultVersionId
              ? { status: "loading", versionId: defaultVersionId }
              : { status: "idle" },
          );
          setState({ data, status: "ready" });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setState({ message: errorMessage(error), status: "error" });
        }
      });

    return () => {
      active = false;
    };
  }, [loadAttempt]);

  const versions = useMemo(
    () => (state.status === "ready" ? selectableVersions(state.data.versions) : []),
    [state],
  );
  const selectableVersionIds = useMemo(
    () => new Set(versions.map((version) => version.id)),
    [versions],
  );
  const selectedVersion = versions.find((version) => version.id === selectedVersionId) ?? null;
  const projectKey = state.status === "ready" ? state.data.context.project.key : null;

  useEffect(() => {
    if (!projectKey || !selectedVersionId) {
      return;
    }

    let active = true;

    loadReleaseAssessment(projectKey, selectedVersionId)
      .then((assessment) => {
        if (active) {
          setAssessmentState({
            assessment,
            isRefreshing: false,
            stale: false,
            status: "ready",
          });
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }

        const message = errorMessage(error);
        setAssessmentState((current) =>
          current.status === "ready" && current.assessment.release.id === selectedVersionId
            ? {
                ...current,
                isRefreshing: false,
                refreshError: message,
                stale: true,
              }
            : { message, status: "error", versionId: selectedVersionId },
        );
      });

    return () => {
      active = false;
    };
  }, [assessmentAttempt, projectKey, selectedVersionId]);

  function retryShell(): void {
    setSelectedVersionId(null);
    setAssessmentState({ status: "idle" });
    setState({ status: "loading" });
    setLoadAttempt((attempt) => attempt + 1);
  }

  function retryAssessment(): void {
    if (!selectedVersionId) {
      return;
    }

    setAssessmentState((current) =>
      current.status === "ready"
        ? { ...current, isRefreshing: true }
        : { status: "loading", versionId: selectedVersionId },
    );

    setAssessmentAttempt((attempt) => attempt + 1);
  }

  useEffect(() => {
    if (selectedVersionId) {
      router.current?.showVersion(selectedVersionId);
    }
  }, [selectedVersionId]);

  function selectVersion(versionId: string): void {
    if (versionId === selectedVersionId) {
      return;
    }

    setAssessmentState({ status: "loading", versionId });
    setSelectedVersionId(versionId);
  }

  return (
    <main className="app-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Release intelligence</p>
          <h1>Conforge</h1>
          <p className="subtitle">Jira release readiness and decision history.</p>
        </div>

        {state.status === "ready" ? (
          <span className="project-badge">Project {state.data.context.project.key}</span>
        ) : null}
      </header>

      {state.status === "loading" ? (
        <section className="state-panel" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <div>
            <h2>Connecting to Jira</h2>
            <p>Loading the project context and available releases.</p>
          </div>
        </section>
      ) : null}

      {state.status === "error" ? (
        <section className="state-panel state-panel--error" role="alert">
          <div>
            <h2>Conforge is not connected</h2>
            <p>{state.message}</p>
            <button className="button button--primary" type="button" onClick={retryShell}>
              Try again
            </button>
          </div>
        </section>
      ) : null}

      {state.status === "ready" ? (
        <>
          <section className="card release-picker" aria-labelledby="release-picker-title">
            <div className="release-picker__heading">
              <div>
                <p className="card-label">Release review</p>
                <h2 id="release-picker-title">Choose a Jira release</h2>
                <p>Select the version whose shipping evidence you want Conforge to review.</p>
              </div>

              <span className="version-count">
                {versions.length} {versions.length === 1 ? "release" : "releases"}
              </span>
            </div>

            {versions.length > 0 ? (
              <div className="field-group">
                <label htmlFor="release-version">Release</label>
                <select
                  id="release-version"
                  value={selectedVersion?.id ?? ""}
                  onChange={(event) => selectVersion(event.target.value)}
                >
                  {versions.map((version) => (
                    <option key={version.id} value={version.id}>
                      {optionLabel(version)}
                    </option>
                  ))}
                </select>
                <p className="field-help">
                  Archived versions are hidden. Released versions remain available for outcome
                  capture and history.
                </p>
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-state__icon" aria-hidden="true">
                  0
                </span>
                <div>
                  <h3>No available releases</h3>
                  <p>
                    This project has no visible, non-archived Jira versions. Create or unarchive a
                    version in Jira, then try again.
                  </p>
                  <button className="button" type="button" onClick={retryShell}>
                    Reload releases
                  </button>
                </div>
              </div>
            )}
          </section>

          {selectedVersion ? (
            <>
              <section className="card release-context">
                <p className="card-label">Selected release</p>
                <div className="release-context__content">
                  <div>
                    <h2>{selectedVersion.name}</h2>
                    <div className="release-meta">
                      <span
                        className={`status-pill ${selectedVersion.released ? "status-pill--released" : ""}`}
                      >
                        {selectedVersion.released ? "Released" : "Unreleased"}
                      </span>
                      <span>{formatReleaseDate(selectedVersion.releaseDate)}</span>
                    </div>
                  </div>
                  <span className="release-id">Version {selectedVersion.id}</span>
                </div>
              </section>

              {assessmentState.status === "idle" ||
              assessmentState.status === "loading" ||
              (assessmentState.status === "ready" &&
                assessmentState.assessment.release.id !== selectedVersion.id) ||
              (assessmentState.status === "error" &&
                assessmentState.versionId !== selectedVersion.id) ? (
                <section className="state-panel assessment-loading" aria-live="polite">
                  <span className="spinner" aria-hidden="true" />
                  <div>
                    <h2>Checking release evidence</h2>
                    <p>
                      Reviewing Jira work, blockers, required verification, pull requests, and
                      deployments.
                    </p>
                  </div>
                </section>
              ) : null}

              {assessmentState.status === "error" &&
              assessmentState.versionId === selectedVersion.id ? (
                <section className="state-panel state-panel--error assessment-error" role="alert">
                  <div>
                    <h2>Assessment could not be loaded</h2>
                    <p>{assessmentState.message}</p>
                    <button
                      className="button button--primary"
                      type="button"
                      onClick={retryAssessment}
                    >
                      Retry assessment
                    </button>
                  </div>
                </section>
              ) : null}

              {assessmentState.status === "ready" &&
              assessmentState.assessment.release.id === selectedVersion.id ? (
                <>
                  <AssessmentPanel
                    assessment={assessmentState.assessment}
                    isRefreshing={assessmentState.isRefreshing}
                    onRefresh={retryAssessment}
                    refreshError={assessmentState.refreshError}
                    stale={assessmentState.stale}
                  />
                  {projectKey ? (
                    <AskConforge
                      projectKey={projectKey}
                      versionId={selectedVersion.id}
                      versionName={selectedVersion.name}
                    />
                  ) : null}
                  <HistoryPanel
                    assessment={assessmentState.assessment}
                    onOpenVersion={(versionId) => {
                      selectVersion(versionId);
                      window.scrollTo({ behavior: "smooth", top: 0 });
                    }}
                    selectableVersionIds={selectableVersionIds}
                  />
                </>
              ) : null}

              {projectKey ? (
                <TimelinePanel
                  key={selectedVersion.id}
                  assessment={
                    assessmentState.status === "ready" &&
                    assessmentState.assessment.release.id === selectedVersion.id
                      ? assessmentState.assessment
                      : null
                  }
                  assessmentStale={
                    assessmentState.status === "ready" &&
                    (assessmentState.stale || assessmentState.isRefreshing)
                  }
                  onAssessmentChanged={retryAssessment}
                  projectKey={projectKey}
                  version={selectedVersion}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
