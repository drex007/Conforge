import { useEffect, useState } from "react";

import { loadForgeShell, type ForgeShellData } from "./forge/client.js";

type ShellState =
  | { status: "loading" }
  | { message: string; status: "error" }
  | { data: ForgeShellData; status: "ready" };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Conforge could not be initialized";
}

export function App() {
  const [state, setState] = useState<ShellState>({ status: "loading" });

  useEffect(() => {
    let active = true;

    loadForgeShell()
      .then((data) => {
        if (active) {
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
  }, []);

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
            <p>Loading the project context and checking the Conforge API.</p>
          </div>
        </section>
      ) : null}

      {state.status === "error" ? (
        <section className="state-panel state-panel--error" role="alert">
          <div>
            <h2>Conforge is not connected</h2>
            <p>{state.message}</p>
            <p className="hint">Open this page from Jira after the Forge app is deployed.</p>
          </div>
        </section>
      ) : null}

      {state.status === "ready" ? (
        <section className="content-grid">
          <article className="card card--primary">
            <p className="card-label">Current project</p>
            <h2>{state.data.context.project.key}</h2>
            <p>
              Conforge is connected to this Jira project. Release selection and the readiness
              overview are the next pieces to add.
            </p>
          </article>

          <article className="card">
            <p className="card-label">System status</p>
            <div className="status-row">
              <span className="status-dot" aria-hidden="true" />
              <div>
                <h2>API connected</h2>
                <p>The remote service is available through Forge.</p>
              </div>
            </div>
          </article>
        </section>
      ) : null}
    </main>
  );
}
