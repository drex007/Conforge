import { rovo } from "@forge/bridge";
import { useEffect, useState } from "react";

import { ROVO_AGENT_KEY, ROVO_AGENT_NAME, suggestedPrompts } from "./rovo-prompts.js";

type RovoAvailability = "checking" | "enabled" | "unavailable";

interface AskConforgeProps {
  projectKey: string;
  versionId: string;
  versionName: string;
}

export function AskConforge({ projectKey, versionId, versionName }: AskConforgeProps) {
  const [availability, setAvailability] = useState<RovoAvailability>("checking");
  const [openError, setOpenError] = useState<string | null>(null);
  const prompts = suggestedPrompts(projectKey, versionName, versionId);

  useEffect(() => {
    let active = true;

    rovo
      .isEnabled()
      .then((enabled) => {
        if (active) {
          setAvailability(enabled ? "enabled" : "unavailable");
        }
      })
      .catch(() => {
        if (active) {
          setAvailability("unavailable");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  async function ask(prompt: string): Promise<void> {
    setOpenError(null);

    try {
      await rovo.open({
        agentKey: ROVO_AGENT_KEY,
        agentName: ROVO_AGENT_NAME,
        prompt,
        type: "forge",
      });
    } catch {
      setOpenError(
        `Rovo Chat could not be opened here. Open Rovo Chat, choose ${ROVO_AGENT_NAME}, and ask the question below.`,
      );
    }
  }

  return (
    <section className="card ask-card" aria-labelledby="ask-conforge-title">
      <p className="card-label">Rovo</p>
      <h2 id="ask-conforge-title">Ask Conforge</h2>
      <p className="field-help">
        {ROVO_AGENT_NAME} reads the same assessment as this page and can explain findings or draft a
        decision. Decisions are still recorded here by a project administrator.
      </p>

      {availability === "enabled" ? (
        <div className="button-row button-row--wrap">
          {prompts.map((item) => (
            <button
              key={item.label}
              className="button"
              type="button"
              onClick={() => void ask(item.prompt)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      {availability === "checking" ? (
        <p className="field-help">Checking Rovo availability…</p>
      ) : null}

      {availability === "unavailable" || openError ? (
        <div className="tag-preview" role={openError ? "alert" : undefined}>
          <p>
            {openError ??
              `Rovo is not available from this page. In Rovo Chat, choose ${ROVO_AGENT_NAME} and ask:`}
          </p>
          <p>
            <code>{prompts[0]?.prompt}</code>
          </p>
        </div>
      ) : null}
    </section>
  );
}
