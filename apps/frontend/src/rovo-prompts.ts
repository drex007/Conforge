/** Must match the `rovo:agent` key and name in manifest.yml. */
export const ROVO_AGENT_KEY = "conforge-release-advisor";
export const ROVO_AGENT_NAME = "Conforge Release Advisor";

export function suggestedPrompts(projectKey: string, versionName: string, versionId: string) {
  const release = `${projectKey} release "${versionName}" (version ID ${versionId})`;

  return [
    {
      label: "What do we need to do before shipping?",
      prompt: `What do we need to do before shipping ${release}?`,
    },
    {
      label: "Draft a hold decision from this evidence.",
      prompt: `Draft a hold decision for ${release} from the Conforge evidence.`,
    },
  ];
}
