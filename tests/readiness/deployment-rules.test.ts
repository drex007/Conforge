import { describe, expect, it } from "vitest";

import {
  evaluateLinkedDeploymentRules,
  type LinkedDeploymentEvidence,
} from "../../packages/readiness/src/index.js";

function deployment(overrides: Partial<LinkedDeploymentEvidence>): LinkedDeploymentEvidence {
  return {
    environmentKey: "pipe|prod",
    environmentName: "production",
    environmentType: "PRODUCTION",
    id: "d1",
    lastUpdatedAt: "2026-12-01T10:00:00Z",
    name: "payments-api #7",
    sequenceNumber: 7,
    state: "SUCCESSFUL",
    url: "https://ci.example.com/d1",
    ...overrides,
  };
}

const counts = { incompleteIssueCount: 0, queriedIssueCount: 1, releaseIssueCount: 1 };

describe("linked deployment rules", () => {
  it("flags only the latest failed deployment per pipeline and environment", () => {
    const result = evaluateLinkedDeploymentRules({
      ...counts,
      deployments: [
        deployment({ id: "old-failure", lastUpdatedAt: "2026-11-01T00:00:00Z", state: "FAILED" }),
        deployment({ id: "latest-success" }),
        deployment({
          environmentKey: "pipe|staging",
          environmentName: "staging",
          environmentType: "STAGING",
          id: "staging-rollback",
          name: "payments-api #8",
          state: "ROLLED_BACK",
        }),
      ],
    });

    expect(result.findings).toEqual([
      {
        category: "LINKED_DEPLOYMENT",
        evidence: { label: "payments-api #8", url: "https://ci.example.com/d1" },
        id: "graph.deployment.failed:staging-rollback",
        nextAction:
          "Check why the staging deployment was rolled back, then redeploy or confirm the release does not depend on it.",
        ruleId: "graph.deployment.failed",
        severity: "REVIEW",
        summary: "The latest staging deployment, payments-api #8, was rolled back.",
      },
    ]);
    expect(result.coverage).toEqual([
      {
        checkedItemCount: 3,
        source: "TEAMWORK_GRAPH_DEPLOYMENTS",
        status: "COMPLETE",
        summary: "3 linked deployments checked; latest production deployment successful",
      },
    ]);
  });

  it("uses the sequence number when timestamps match", () => {
    const result = evaluateLinkedDeploymentRules({
      ...counts,
      deployments: [
        deployment({ id: "a", sequenceNumber: 9, state: "FAILED" }),
        deployment({ id: "b", sequenceNumber: 8 }),
      ],
    });

    expect(result.findings.map((finding) => finding.id)).toEqual(["graph.deployment.failed:a"]);
  });

  it("ignores failures in development environments", () => {
    const result = evaluateLinkedDeploymentRules({
      ...counts,
      deployments: [
        deployment({ environmentKey: "pipe|dev", environmentType: "DEVELOPMENT", state: "FAILED" }),
      ],
    });

    expect(result.findings).toEqual([]);
    expect(result.coverage[0]?.summary).toBe("1 linked deployment checked; none to production");
  });

  it("reports an empty but complete result and incomplete scans", () => {
    expect(evaluateLinkedDeploymentRules({ ...counts, deployments: [] }).coverage[0]).toMatchObject(
      { status: "COMPLETE", summary: "No linked deployments found" },
    );
    expect(
      evaluateLinkedDeploymentRules({ ...counts, deployments: [], incompleteIssueCount: 1 })
        .coverage[0],
    ).toMatchObject({
      status: "INCOMPLETE",
      summary: "0 linked deployments found; evidence incomplete for 1 release issue",
    });
  });

  it("rejects duplicate deployment IDs", () => {
    expect(() =>
      evaluateLinkedDeploymentRules({ ...counts, deployments: [deployment({}), deployment({})] }),
    ).toThrow("inconsistent");
  });
});
