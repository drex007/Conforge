import { describe, expect, it, vi } from "vitest";

import { AppError } from "../../apps/api/src/errors/app-error.js";
import { createJiraVersionClient, type JiraFetch } from "../../apps/api/src/jira/versions.js";
import { listProjectVersionsResponseSchema } from "../../packages/contracts/src/index.js";

const request = {
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  projectKey: "PAY",
  userToken: "jira-user-token",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

describe("Jira project version client", () => {
  it("pages through Jira versions and normalizes the shared release contract", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          isLast: false,
          startAt: 0,
          values: [
            {
              archived: false,
              id: "10001",
              name: "Payments 2.0",
              projectId: 10000,
              releaseDate: "2026-12-12",
              released: false,
              self: "https://example.atlassian.net/rest/api/3/version/10001",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          isLast: true,
          startAt: 1,
          values: [
            {
              archived: true,
              id: 10002,
              name: "Payments 1.0",
              projectId: "10000",
              released: true,
            },
          ],
        }),
      );
    const listProjectVersions = createJiraVersionClient({ fetch: fetchJira });

    const result = await listProjectVersions(request);

    expect(listProjectVersionsResponseSchema.parse(result)).toEqual({
      versions: [
        {
          archived: false,
          id: "10001",
          name: "Payments 2.0",
          projectId: "10000",
          projectKey: "PAY",
          releaseDate: "2026-12-12",
          released: false,
        },
        {
          archived: true,
          id: "10002",
          name: "Payments 1.0",
          projectId: "10000",
          projectKey: "PAY",
          releaseDate: null,
          released: true,
        },
      ],
    });
    expect(fetchJira).toHaveBeenCalledTimes(2);

    const [firstUrl, firstInit] = fetchJira.mock.calls[0] ?? [];
    const [secondUrl] = fetchJira.mock.calls[1] ?? [];

    expect(String(firstUrl)).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/project/PAY/version?startAt=0&maxResults=100",
    );
    expect(String(secondUrl)).toContain("startAt=1");
    expect(firstInit).toMatchObject({
      headers: {
        accept: "application/json",
        authorization: "Bearer jira-user-token",
      },
      method: "GET",
    });
  });

  it.each([
    [400, "INVALID_JIRA_PROJECT", 400],
    [401, "JIRA_AUTHENTICATION_FAILED", 401],
    [403, "JIRA_PERMISSION_DENIED", 403],
    [404, "JIRA_PROJECT_NOT_FOUND", 404],
    [429, "JIRA_RATE_LIMITED", 503],
    [500, "JIRA_REQUEST_FAILED", 502],
  ])("maps Jira status %i to a safe application error", async (jiraStatus, code, statusCode) => {
    const listProjectVersions = createJiraVersionClient({
      fetch: vi.fn(async () => jsonResponse({ secret: "must not escape" }, jiraStatus)),
    });

    await expect(listProjectVersions(request)).rejects.toMatchObject<AppError>({
      code,
      statusCode,
    });
  });

  it("rejects malformed Jira responses", async () => {
    const listProjectVersions = createJiraVersionClient({
      fetch: vi.fn(async () => jsonResponse({ values: "not-an-array" })),
    });

    await expect(listProjectVersions(request)).rejects.toMatchObject<AppError>({
      code: "INVALID_JIRA_RESPONSE",
      statusCode: 502,
    });
  });

  it("reports network failures without exposing their details", async () => {
    const listProjectVersions = createJiraVersionClient({
      fetch: vi.fn(async () => {
        throw new Error("request failed with jira-user-token");
      }),
    });

    await expect(listProjectVersions(request)).rejects.toEqual(
      new AppError("JIRA_UNAVAILABLE", "Jira is temporarily unavailable", 502),
    );
  });

  it("bounds pagination when Jira does not finish the result set", async () => {
    const listProjectVersions = createJiraVersionClient({
      fetch: vi.fn(async () =>
        jsonResponse({
          isLast: false,
          startAt: 0,
          values: [{ id: "1", name: "One", projectId: "10000" }],
        }),
      ),
      maxPages: 1,
    });

    await expect(listProjectVersions(request)).rejects.toMatchObject<AppError>({
      code: "JIRA_PAGE_LIMIT_EXCEEDED",
      statusCode: 502,
    });
  });
});
