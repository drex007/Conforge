import { describe, expect, it, vi } from "vitest";

import {
  DEVELOPMENT_SUMMARY_FIELD_TYPE,
  createJiraDevelopmentSummaryClient,
  parseDevelopmentSummary,
} from "../../apps/api/src/jira/development-summary.js";

function cachedSummary(summary: Record<string, unknown>) {
  return JSON.stringify({ cachedValue: { errors: [], summary }, isStale: false });
}

const openAndMerged =
  "{pullrequest={dataType=pullrequest, state=OPEN, stateCount=1}, json=" +
  cachedSummary({
    "deployment-environment": {
      overall: { count: 2, successfulCount: 1, topEnvironments: [{ title: "production" }] },
    },
    pullrequest: { overall: { count: 2, open: true, state: "OPEN", stateCount: 1 } },
  }) +
  "}";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

describe("Jira development summary", () => {
  it("parses the string form Jira returns for the development field", () => {
    expect(parseDevelopmentSummary(openAndMerged)).toEqual({
      deployments: { count: 2, successfulCount: 1 },
      pullRequests: { count: 2, state: "OPEN", stateCount: 1 },
    });
  });

  it("treats an empty field as no development activity", () => {
    for (const value of [null, undefined, "", "{}"]) {
      expect(parseDevelopmentSummary(value)).toEqual({
        deployments: { count: 0, successfulCount: 0 },
        pullRequests: { count: 0, state: null, stateCount: 0 },
      });
    }
  });

  it("reads a summary without deployments as having none", () => {
    expect(
      parseDevelopmentSummary(
        `{json=${cachedSummary({ pullrequest: { overall: { count: 1, state: "MERGED", stateCount: 1 } } })}}`,
      ),
    ).toEqual({
      deployments: { count: 0, successfulCount: 0 },
      pullRequests: { count: 1, state: "MERGED", stateCount: 1 },
    });
  });

  it("falls back to the pull request prefix when the JSON part is unreadable", () => {
    expect(
      parseDevelopmentSummary("{pullrequest={dataType=pullrequest, state=MERGED, stateCount=2}}"),
    ).toEqual({ deployments: null, pullRequests: { count: 2, state: "MERGED", stateCount: 2 } });
  });

  it("returns null for a value it cannot read", () => {
    expect(parseDevelopmentSummary("something else")).toBeNull();
    expect(parseDevelopmentSummary(42)).toBeNull();
  });

  it("finds the development field and reads release issues under the user's token", async () => {
    const fetchJira = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);

      if (url.pathname.endsWith("/rest/api/3/field")) {
        return jsonResponse([
          { id: "summary", schema: { system: "summary" } },
          { id: "customfield_10000", schema: { custom: DEVELOPMENT_SUMMARY_FIELD_TYPE } },
        ]);
      }

      expect(url.pathname).toBe("/ex/jira/cloud-1/rest/api/3/search/jql");
      expect(JSON.parse(String(init?.body))).toEqual({
        fields: ["customfield_10000"],
        jql: "id in (30001,30002)",
        maxResults: 100,
      });
      return jsonResponse({
        issues: [
          { fields: { customfield_10000: openAndMerged }, id: "30001", key: "SHOP-1" },
          { fields: { customfield_10000: "{}" }, id: "30002", key: "SHOP-2" },
        ],
      });
    });
    const onRawSummary = vi.fn();
    const load = createJiraDevelopmentSummaryClient({ fetch: fetchJira, onRawSummary });

    const summaries = await load({
      apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
      issueIds: ["30001", "30002", "30001", "not-an-id"],
      userToken: "jira-user-token",
    });

    expect(summaries.get("30001")?.pullRequests?.state).toBe("OPEN");
    expect(summaries.get("30002")?.pullRequests?.count).toBe(0);
    expect(fetchJira.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: "Bearer jira-user-token",
    });
    expect(onRawSummary).toHaveBeenCalledOnce();
    expect(onRawSummary).toHaveBeenCalledWith("30001", openAndMerged);

    await load({
      apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
      issueIds: ["30001"],
      userToken: "jira-user-token",
    });
    expect(fetchJira.mock.calls.filter(([url]) => String(url).endsWith("/field"))).toHaveLength(1);
  });

  it("returns no summaries when Jira fails or has no development field", async () => {
    const failing = createJiraDevelopmentSummaryClient({
      fetch: vi.fn(async () => jsonResponse({ errorMessages: ["nope"] }, 403)),
    });
    const noField = createJiraDevelopmentSummaryClient({
      fetch: vi.fn(async () => jsonResponse([{ id: "summary", schema: { system: "summary" } }])),
    });
    const input = {
      apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
      issueIds: ["30001"],
      userToken: "jira-user-token",
    };

    await expect(failing(input)).resolves.toEqual(new Map());
    await expect(noField(input)).resolves.toEqual(new Map());
  });
});
