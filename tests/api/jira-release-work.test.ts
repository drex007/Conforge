import { describe, expect, it, vi } from "vitest";

import { AppError } from "../../apps/api/src/errors/app-error.js";
import {
  createJiraReleaseVersionClient,
  createJiraReleaseWorkClient,
} from "../../apps/api/src/jira/release-work.js";
import type { JiraFetch } from "../../apps/api/src/jira/versions.js";

const input = {
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  projectKey: "PAY",
  userToken: "jira-user-token",
  versionId: "10001",
};

const versionResponse = {
  archived: false,
  id: "10001",
  name: "Payments 2.0",
  project: "PAY",
  projectId: 10000,
  releaseDate: "2026-12-12",
  released: false,
};

function issue(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fields: {
      assignee: { accountId: "account-1", displayName: "Ada Lovelace" },
      issuelinks: [
        {
          id: "90001",
          inwardIssue: { id: "20001", key: "PLAT-1" },
          type: {
            id: "10000",
            inward: "is blocked by",
            name: "Blocks",
            outward: "blocks",
          },
        },
      ],
      labels: ["conforge-required", "conforge-area-payments"],
      security: null,
      status: { statusCategory: { key: "indeterminate", name: "In Progress" } },
    },
    id,
    key: `PAY-${id}`,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

describe("Jira release work client", () => {
  it("validates the version, pages enhanced JQL, and normalizes minimal issue evidence", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(versionResponse))
      .mockResolvedValueOnce(
        jsonResponse({ isLast: false, issues: [issue("30001")], nextPageToken: "page-2" }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          isLast: true,
          issues: [
            issue("30002", {
              fields: {
                assignee: null,
                issuelinks: [
                  {
                    id: "90002",
                    outwardIssue: { id: "20002", key: "PAY-99" },
                    type: {
                      id: "10000",
                      inward: "is blocked by",
                      name: "Blocks",
                      outward: "blocks",
                    },
                  },
                ],
                labels: [],
                security: { id: "10100", name: "Restricted" },
                status: { statusCategory: { key: "done", name: "Done" } },
              },
            }),
          ],
        }),
      );
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira });

    await expect(loadReleaseWork(input)).resolves.toEqual({
      issues: [
        {
          assignee: { accountId: "account-1", displayName: "Ada Lovelace" },
          hasIssueSecurity: false,
          id: "30001",
          key: "PAY-30001",
          labels: ["conforge-required", "conforge-area-payments"],
          links: [
            {
              description: "is blocked by",
              direction: "INWARD",
              id: "90001",
              targetIssueId: "20001",
              targetIssueKey: "PLAT-1",
              typeId: "10000",
              typeName: "Blocks",
            },
          ],
          statusCategoryKey: "indeterminate",
          statusCategoryName: "In Progress",
        },
        {
          assignee: null,
          hasIssueSecurity: true,
          id: "30002",
          key: "PAY-30002",
          labels: [],
          links: [
            {
              description: "blocks",
              direction: "OUTWARD",
              id: "90002",
              targetIssueId: "20002",
              targetIssueKey: "PAY-99",
              typeId: "10000",
              typeName: "Blocks",
            },
          ],
          statusCategoryKey: "done",
          statusCategoryName: "Done",
        },
      ],
      release: {
        archived: false,
        id: "10001",
        name: "Payments 2.0",
        projectId: "10000",
        projectKey: "PAY",
        releaseDate: "2026-12-12",
        released: false,
      },
    });
    expect(fetchJira).toHaveBeenCalledTimes(3);

    const [versionUrl, versionInit] = fetchJira.mock.calls[0] ?? [];
    const [searchUrl, searchInit] = fetchJira.mock.calls[1] ?? [];
    const [, secondSearchInit] = fetchJira.mock.calls[2] ?? [];

    expect(String(versionUrl)).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/version/10001",
    );
    expect(versionInit).toMatchObject({
      headers: { authorization: "Bearer jira-user-token" },
      method: "GET",
    });
    expect(String(searchUrl)).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/search/jql",
    );
    expect(JSON.parse(String(searchInit?.body))).toEqual({
      fields: ["assignee", "issuelinks", "labels", "security", "status"],
      jql: "project = 10000 AND fixVersion = 10001 ORDER BY key ASC",
      maxResults: 100,
    });
    expect(JSON.parse(String(secondSearchInit?.body))).toMatchObject({
      nextPageToken: "page-2",
    });
  });

  it("rejects a release ID that cannot safely enter JQL", async () => {
    const fetchJira = vi.fn<JiraFetch>();
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira });

    await expect(
      loadReleaseWork({ ...input, versionId: "10001 OR project = SECRET" }),
    ).rejects.toMatchObject<AppError>({ code: "INVALID_RELEASE_ID", statusCode: 400 });
    expect(fetchJira).not.toHaveBeenCalled();
  });

  it("rejects a version that belongs to another project before searching issues", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse({ ...versionResponse, project: "OTHER" }));
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira });

    await expect(loadReleaseWork(input)).rejects.toMatchObject<AppError>({
      code: "RELEASE_NOT_FOUND",
      statusCode: 404,
    });
    expect(fetchJira).toHaveBeenCalledOnce();
  });

  it("checks the project by ID when Jira omits the project key from the version", async () => {
    // Shape returned by GET /rest/api/3/version/{id} on a live Jira Cloud site.
    const withoutKey: Partial<typeof versionResponse> = { ...versionResponse };
    delete withoutKey.project;
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(withoutKey))
      .mockResolvedValueOnce(jsonResponse({ id: "10000", key: "PAY" }));
    const loadVersion = createJiraReleaseVersionClient({ fetch: fetchJira });

    await expect(loadVersion({ ...input, projectKey: "pay" })).resolves.toMatchObject({
      id: "10001",
      projectId: "10000",
      projectKey: "PAY",
    });
    expect(String(fetchJira.mock.calls[1]?.[0])).toBe(
      "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/project/pay",
    );
  });

  it("rejects a keyless version whose project ID differs from the project", async () => {
    const withoutKey: Partial<typeof versionResponse> = { ...versionResponse };
    delete withoutKey.project;
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(withoutKey))
      .mockResolvedValueOnce(jsonResponse({ id: "99999", key: "PAY" }));
    const loadVersion = createJiraReleaseVersionClient({ fetch: fetchJira });

    await expect(loadVersion(input)).rejects.toMatchObject<AppError>({
      code: "RELEASE_NOT_FOUND",
      statusCode: 404,
    });
  });

  it.each([
    [401, "JIRA_AUTHENTICATION_FAILED", 401],
    [403, "JIRA_PERMISSION_DENIED", 403],
    [404, "RELEASE_NOT_FOUND", 404],
    [429, "JIRA_RATE_LIMITED", 503],
    [500, "JIRA_REQUEST_FAILED", 502],
  ])("maps Jira status %i to a safe error", async (jiraStatus, code, statusCode) => {
    const loadReleaseWork = createJiraReleaseWorkClient({
      fetch: vi.fn(async () => jsonResponse({ secret: "must not escape" }, jiraStatus)),
    });

    await expect(loadReleaseWork(input)).rejects.toMatchObject<AppError>({ code, statusCode });
  });

  it("rejects malformed issue evidence", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(versionResponse))
      .mockResolvedValueOnce(
        jsonResponse({
          isLast: true,
          issues: [issue("30001", { fields: { labels: ["missing-required-fields"] } })],
        }),
      );
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira });

    await expect(loadReleaseWork(input)).rejects.toMatchObject<AppError>({
      code: "INVALID_JIRA_RESPONSE",
      statusCode: 502,
    });
  });

  it("rejects missing or repeated pagination tokens", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(versionResponse))
      .mockResolvedValueOnce(jsonResponse({ isLast: false, issues: [], nextPageToken: "repeat" }))
      .mockResolvedValueOnce(jsonResponse({ isLast: false, issues: [], nextPageToken: "repeat" }));
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira });

    await expect(loadReleaseWork(input)).rejects.toMatchObject<AppError>({
      code: "INVALID_JIRA_RESPONSE",
      statusCode: 502,
    });
  });

  it("bounds scans that exceed the configured page limit", async () => {
    const fetchJira = vi
      .fn<JiraFetch>()
      .mockResolvedValueOnce(jsonResponse(versionResponse))
      .mockResolvedValueOnce(jsonResponse({ isLast: false, issues: [], nextPageToken: "page-2" }));
    const loadReleaseWork = createJiraReleaseWorkClient({ fetch: fetchJira, maxPages: 1 });

    await expect(loadReleaseWork(input)).rejects.toMatchObject<AppError>({
      code: "JIRA_PAGE_LIMIT_EXCEEDED",
      statusCode: 502,
    });
  });
});
