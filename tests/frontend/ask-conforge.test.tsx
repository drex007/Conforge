import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@forge/bridge", () => ({
  rovo: { isEnabled: vi.fn(async () => true), open: vi.fn(async () => undefined) },
}));

import { AskConforge } from "../../apps/frontend/src/ask-conforge.js";
import {
  ROVO_AGENT_KEY,
  ROVO_AGENT_NAME,
  suggestedPrompts,
} from "../../apps/frontend/src/rovo-prompts.js";

describe("Ask Conforge", () => {
  it("prefills the project, release name, and version ID in suggested prompts", () => {
    expect(suggestedPrompts("PAY", "Card Issuance 2.4", "10001")).toEqual([
      {
        label: "What do we need to do before shipping?",
        prompt:
          'What do we need to do before shipping PAY release "Card Issuance 2.4" (version ID 10001)?',
      },
      {
        label: "Draft a hold decision from this evidence.",
        prompt:
          'Draft a hold decision for PAY release "Card Issuance 2.4" (version ID 10001) from the Conforge evidence.',
      },
    ]);
  });

  it("matches the agent key declared in the manifest", async () => {
    const { readFile } = await import("node:fs/promises");
    const manifest = await readFile(new URL("../../manifest.yml", import.meta.url), "utf8");

    expect(manifest).toContain(`- key: ${ROVO_AGENT_KEY}`);
    expect(manifest).toContain(`name: ${ROVO_AGENT_NAME}`);
  });

  it("explains that decisions stay in the dashboard", () => {
    const html = renderToStaticMarkup(
      <AskConforge projectKey="PAY" versionId="10001" versionName="Card Issuance 2.4" />,
    );

    expect(html).toContain("Ask Conforge");
    expect(html).toContain("recorded here by a project administrator");
  });
});
