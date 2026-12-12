import { describe, expect, it, vi } from "vitest";

// @ts-expect-error The seed script is plain JavaScript without type declarations.
import {
  createJiraClient,
  demoPlan,
  hasIncomingBlocker,
  seedDemo,
} from "../../scripts/seed-demo.mjs";

describe("demo seed plan", () => {
  const plan = demoPlan({ today: new Date("2026-12-10T12:00:00Z") });

  it("covers the walkthrough fixtures", () => {
    expect(plan.versions.map((version: { name: string }) => version.name)).toEqual([
      "Card Issuance 2.4",
      "Card Issuance 2.5",
      "Onboarding 1.0",
    ]);
    expect(plan.versions[0].releaseDate).toBe("2026-12-17");

    const labelsFor = (ref: string) =>
      plan.issues.find((issue: { ref: string }) => issue.ref === ref).labels;
    expect(labelsFor("stagingVerification")).toContain("conforge-required");
    expect(labelsFor("cardApi")).toContain("conforge-area-card-issuance");
    expect(labelsFor("cardBalanceUi")).toContain("conforge-area-card-issuance");
    expect(labelsFor("onboardingChecklist")).toContain("conforge-area-onboarding");
    expect(
      plan.issues.every((issue: { labels: string[] }) => issue.labels.includes("conforge-demo")),
    ).toBe(true);
  });

  it("includes both an incoming and an outgoing Blocks link", () => {
    expect(plan.links).toEqual([
      { blocked: "cardApi", blocker: "platformBlocker" },
      { blocked: "downstreamDashboard", blocker: "cardApi" },
    ]);
  });

  it("recognizes an incoming blocker from the blocked issue's links", () => {
    const issue = {
      fields: {
        issuelinks: [
          { inwardIssue: { key: "PLAT-1" }, type: { name: "Blocks" } },
          { outwardIssue: { key: "PLAT-2" }, type: { name: "Blocks" } },
        ],
      },
    };

    expect(hasIncomingBlocker(issue, "PLAT-1")).toBe(true);
    expect(hasIncomingBlocker(issue, "PLAT-2")).toBe(false);
  });

  it("prints a dry run without credentials", async () => {
    const log = vi.fn();

    await expect(seedDemo({}, { dryRun: true, log })).resolves.toBeNull();
    expect(log.mock.calls.flat().join("\n")).toContain("PLAT: Raise the provider API rate limit");
  });

  it("requires credentials for a real run", async () => {
    await expect(seedDemo({}, { log: vi.fn() })).rejects.toThrow("JIRA_SITE is required");
  });

  it("accepts a write that answers 201 with an empty body", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("", { status: 201 })));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const jira = createJiraClient({
        apiToken: "token",
        email: "demo@example.com",
        site: "https://example.atlassian.net",
      });

      await expect(jira("POST", "/rest/api/3/issueLink", {})).resolves.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
