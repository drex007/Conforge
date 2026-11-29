import { useEffect, useState } from "react";

import { loadForgeShell, type ForgeShellData } from "./forge/client.js";
import { selectDefaultVersion, selectableVersions, type ReleaseVersion } from "./releases.js";

type ShellState =
  | { status: "loading" }
  | { message: string; status: "error" }
  | { data: ForgeShellData; status: "ready" };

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
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    loadForgeShell()
      .then((data) => {
        if (active) {
          setSelectedVersionId(selectDefaultVersion(data.versions)?.id ?? null);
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

  const versions = state.status === "ready" ? selectableVersions(state.data.versions) : [];
  const selectedVersion = versions.find((version) => version.id === selectedVersionId) ?? null;

  function retry(): void {
    setSelectedVersionId(null);
    setState({ status: "loading" });
    setLoadAttempt((attempt) => attempt + 1);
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
            <button className="button button--primary" type="button" onClick={retry}>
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
                  onChange={(event) => setSelectedVersionId(event.target.value)}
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
                  <button className="button" type="button" onClick={retry}>
                    Reload releases
                  </button>
                </div>
              </div>
            )}
          </section>

          {selectedVersion ? (
            <section className="content-grid">
              <article className="card card--primary">
                <p className="card-label">Selected release</p>
                <h2>{selectedVersion.name}</h2>
                <div className="release-meta">
                  <span
                    className={`status-pill ${selectedVersion.released ? "status-pill--released" : ""}`}
                  >
                    {selectedVersion.released ? "Released" : "Unreleased"}
                  </span>
                  <span>{formatReleaseDate(selectedVersion.releaseDate)}</span>
                </div>
                <p>
                  Release evidence and readiness findings for this version will appear here in the
                  next build step.
                </p>
              </article>

              <article className="card">
                <p className="card-label">System status</p>
                <div className="status-row">
                  <span className="status-dot" aria-hidden="true" />
                  <div>
                    <h2>Jira connected</h2>
                    <p>{versions.length} visible release versions loaded with your permissions.</p>
                  </div>
                </div>
              </article>
            </section>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
