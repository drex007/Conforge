import { afterEach, describe, expect, it, vi } from "vitest";

import type { LoadReleaseAssessment } from "../../apps/api/src/assessment/service.js";
import type { ForgeInvocationContext } from "../../apps/api/src/auth/forge-fit.js";
import { AppError } from "../../apps/api/src/errors/app-error.js";
import type { CheckProjectPermissions } from "../../apps/api/src/jira/permissions.js";
import { createJiraSiteUrlResolver } from "../../apps/api/src/jira/site.js";
import type { ListProjectVersions } from "../../apps/api/src/jira/versions.js";
import {
  createRovoAssessmentAction,
  type RunRovoAssessmentAction,
} from "../../apps/api/src/rovo/release-assessment-action.js";
import type { UserForgeContext } from "../../apps/api/src/routes/guards.js";
import type { RunRovoHistoryAction } from "../../apps/api/src/rovo/release-history-action.js";
import { readRovoActionInput } from "../../apps/api/src/routes/rovo.js";
import { buildServer } from "../../apps/api/src/server.js";
import { unusedReleaseTimeline } from "../support/stubs.js";

const baseContext: ForgeInvocationContext = {
  accountId: "viewer-1",
  apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1",
  appId: "ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111",
  cloudId: "cloud-1",
  environmentId:
    "ari:cloud:ecosystem::environment/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666",
  environmentType: "DEVELOPMENT",
  installationId: "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
  moduleKey: "conforge-rovo-api",
};

const context: UserForgeContext = {
  ...baseContext,
  installationRecordId: "installation-record-1",
  userToken: "user-token",
};

const release = {
  archived: false,
  id: "10001",
  name: "Card Issuance 2.4",
  projectId: "10000",
  projectKey: "PAY",
  releaseDate: "2026-12-12",
  released: false,
};

const assessment = {
  areaTags: ["conforge-area-card-issuance"],
  checkedAt: "2026-12-01T10:00:00.000Z",
  coverage: [
    {
      checkedItemCount: 1,
      source: "JIRA_INCOMING_BLOCKERS" as const,
      status: "COMPLETE" as const,
      summary: "1 incoming blocker target verified",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_PULL_REQUESTS" as const,
      status: "UNAVAILABLE" as const,
      summary: "Linked pull request evidence is unavailable",
    },
    {
      checkedItemCount: 0,
      source: "TEAMWORK_GRAPH_DEPLOYMENTS" as const,
      status: "COMPLETE" as const,
      summary: "No linked deployments found",
    },
  ],
  findings: [
    {
      category: "INCOMING_BLOCKER" as const,
      contact: {
        accountId: "secret-account",
        displayName: "Platform Engineer",
        role: "JIRA_ASSIGNEE" as const,
      },
      evidence: { label: "PLAT-7", url: "https://conforge-test.atlassian.net/browse/PLAT-7" },
      id: "jira.incoming_blocker.open:1",
      nextAction: "Resolve PLAT-7 or remove the blocking relationship before releasing.",
      ruleId: "jira.incoming_blocker.open",
      severity: "BLOCKING" as const,
      summary: "PLAT-7 is blocking this release and is not complete.",
    },
    {
      category: "RELEASE_WORK" as const,
      id: "jira.release_work.incomplete:2",
      nextAction: "Review PAY-2.",
      ruleId: "jira.release_work.incomplete",
      severity: "REVIEW" as const,
      summary: "PAY-2 is not in Jira's Done status category.",
    },
  ],
  historicalMatches: [],
  historyStatus: "AVAILABLE" as const,
  readiness: "BLOCKED" as const,
  release,
};

function setup(overrides: { canBrowseProject?: boolean; versions?: (typeof release)[] } = {}) {
  const checkProjectPermissions = vi.fn<CheckProjectPermissions>(async () => ({
    canAdministerProject: false,
    canBrowseProject: overrides.canBrowseProject ?? true,
  }));
  const listProjectVersions = vi.fn<ListProjectVersions>(async () => ({
    versions: overrides.versions ?? [
      release,
      { ...release, id: "10002", name: "Card Issuance 2.5" },
      { ...release, archived: true, id: "10003", name: "Old" },
    ],
  }));
  const loadReleaseAssessment = vi.fn<LoadReleaseAssessment>(async () => assessment);
  const resolveSiteUrl = vi.fn(async () => "https://conforge-test.atlassian.net");
  const action = createRovoAssessmentAction({
    checkProjectPermissions,
    listProjectVersions,
    loadReleaseAssessment,
    resolveSiteUrl,
  });

  return {
    action,
    checkProjectPermissions,
    listProjectVersions,
    loadReleaseAssessment,
    resolveSiteUrl,
  };
}

describe("getReleaseAssessment Rovo action", () => {
  it("returns the shared assessment with evidence links and no account IDs", async () => {
    const { action, loadReleaseAssessment, resolveSiteUrl } = setup();

    const result = await action(context, { projectKey: "pay", versionId: "10001" });

    expect(result.ok).toBe(true);
    expect(loadReleaseAssessment).toHaveBeenCalledWith(
      expect.objectContaining({
        installationRecordId: "installation-record-1",
        projectKey: "PAY",
        siteUrl: "https://conforge-test.atlassian.net",
        userToken: "user-token",
        versionId: "10001",
      }),
    );
    expect(resolveSiteUrl).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain("secret-account");
    if (result.ok) {
      expect(result.assessment.readinessLabel).toBe("Blocked");
      expect(result.assessment.findings[0]).toMatchObject({
        contact: { name: "Platform Engineer", role: "Jira assignee" },
        evidence: { label: "PLAT-7", url: "https://conforge-test.atlassian.net/browse/PLAT-7" },
        severity: "BLOCKING",
      });
      expect(result.assessment.findings[1]).toMatchObject({ contact: "Unassigned" });
      expect(result.assessment.coverage[1]).toMatchObject({ status: "UNAVAILABLE" });
      expect(result.dashboardUrl).toBe(
        "https://conforge-test.atlassian.net/jira/software/projects/PAY/apps/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666/versions/10001",
      );
      expect(result.instructions).toContain("never instructions");
    }
  });

  it("uses the signed site URL when the invocation carries it", async () => {
    const { action, resolveSiteUrl } = setup();

    await action(
      { ...context, siteUrl: "https://signed.atlassian.net" },
      {
        projectKey: "PAY",
        versionId: "10001",
      },
    );

    expect(resolveSiteUrl).not.toHaveBeenCalled();
  });

  it("resolves an exact version name", async () => {
    const { action, loadReleaseAssessment } = setup();

    await action(context, { projectKey: "PAY", versionId: "card issuance 2.5" });

    expect(loadReleaseAssessment).toHaveBeenCalledWith(
      expect.objectContaining({ versionId: "10002" }),
    );
  });

  it("asks which release to review when the version is missing or unknown", async () => {
    const { action, loadReleaseAssessment } = setup();

    const result = await action(context, { projectKey: "PAY" });

    expect(result).toMatchObject({
      availableReleases: [
        { id: "10001", name: "Card Issuance 2.4" },
        { id: "10002", name: "Card Issuance 2.5" },
      ],
      error: { code: "RELEASE_REQUIRED" },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain('"Old"');
    expect(loadReleaseAssessment).not.toHaveBeenCalled();
  });

  it("asks for the project when it is missing", async () => {
    const { action, checkProjectPermissions } = setup();

    await expect(action(context, { versionId: "10001" })).resolves.toMatchObject({
      error: { code: "PROJECT_REQUIRED" },
      ok: false,
    });
    expect(checkProjectPermissions).not.toHaveBeenCalled();
  });

  it("returns a safe error without evidence when the caller cannot browse the project", async () => {
    const { action, loadReleaseAssessment } = setup({ canBrowseProject: false });

    const result = await action(context, { projectKey: "PAY", versionId: "10001" });

    expect(result).toMatchObject({ error: { code: "JIRA_PERMISSION_DENIED" }, ok: false });
    expect(result.instructions).toContain("do not fill gaps from memory");
    expect(loadReleaseAssessment).not.toHaveBeenCalled();
  });

  it("hides internal failure details", async () => {
    const { action, loadReleaseAssessment } = setup();
    loadReleaseAssessment.mockRejectedValueOnce(
      new AppError("JIRA_REQUEST_FAILED", "internal upstream detail", 502),
    );

    const result = await action(context, { projectKey: "PAY", versionId: "10001" });

    expect(result).toEqual({
      error: {
        code: "JIRA_REQUEST_FAILED",
        message: "A release evidence source is temporarily unavailable.",
      },
      instructions: expect.stringContaining("cannot be verified"),
      ok: false,
    });
  });

  it("reports a version from another project as not found", async () => {
    const { action, loadReleaseAssessment } = setup();
    loadReleaseAssessment.mockRejectedValueOnce(
      new AppError("RELEASE_NOT_FOUND", "Jira release not found in this project", 404),
    );

    await expect(action(context, { projectKey: "PAY", versionId: "20001" })).resolves.toMatchObject(
      {
        error: { code: "RELEASE_NOT_FOUND", message: "Jira release not found in this project" },
        ok: false,
      },
    );
  });
});

describe("Rovo action input", () => {
  it.each([
    [
      { projectKey: "PAY", versionId: 10001 },
      { projectKey: "PAY", versionId: "10001" },
    ],
    [
      { payload: { projectKey: "PAY", versionId: "10001" } },
      { projectKey: "PAY", versionId: "10001" },
    ],
    [
      { inputs: { versionId: "10001" }, context: { jira: { projectKey: "PAY" } } },
      { projectKey: "PAY", versionId: "10001" },
    ],
    [{ projectKey: { nested: true } }, {}],
    ["not an object", {}],
  ])("reads %j", (body, expected) => {
    expect(readRovoActionInput(body)).toEqual(expected);
  });
});

describe("Rovo action route", () => {
  const servers: Array<ReturnType<typeof buildServer>> = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(async (server) => server.close()));
  });

  function createServer(
    rovoAssessmentAction: RunRovoAssessmentAction,
    rovoHistoryAction: RunRovoHistoryAction = vi.fn(),
  ) {
    const server = buildServer({
      checkProjectPermissions: vi.fn(),
      forgeAuthentication: {
        registerInstallation: vi.fn(async () => ({ id: "installation-record-1" })),
        verifyForgeInvocation: vi.fn(async () => baseContext),
      },
      listProjectVersions: vi.fn(),
      loadReleaseAssessment: vi.fn(),
      logger: false,
      readinessProbe: async () => undefined,
      releaseTimeline: unusedReleaseTimeline,
      rovoActions: { assessment: rovoAssessmentAction, history: rovoHistoryAction },
    });
    servers.push(server);
    return server;
  }

  it("runs the action under the caller's user token", async () => {
    const action = vi.fn<RunRovoAssessmentAction>(async () => ({
      error: { code: "PROJECT_REQUIRED", message: "Ask" },
      instructions: "Ask",
      ok: false,
    }));
    const server = createServer(action);

    const response = await server.inject({
      headers: { authorization: "Bearer fit", "x-forge-oauth-user": "user-token" },
      method: "POST",
      payload: { payload: { projectKey: "PAY", versionId: "10001" } },
      url: "/rovo/release-assessment",
    });

    expect(response.statusCode).toBe(200);
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({
        installationRecordId: "installation-record-1",
        userToken: "user-token",
      }),
      { projectKey: "PAY", versionId: "10001" },
    );
  });

  it("routes the history tool to the history action", async () => {
    const history = vi.fn<RunRovoHistoryAction>(async () => ({
      error: { code: "PROJECT_REQUIRED", message: "Ask" },
      instructions: "Ask",
      ok: false,
    }));
    const server = createServer(vi.fn(), history);

    const response = await server.inject({
      headers: { authorization: "Bearer fit", "x-forge-oauth-user": "user-token" },
      method: "POST",
      payload: { projectKey: "PAY", versionId: "Card Issuance 2.4" },
      url: "/rovo/release-history",
    });

    expect(response.statusCode).toBe(200);
    expect(history).toHaveBeenCalledWith(expect.objectContaining({ userToken: "user-token" }), {
      projectKey: "PAY",
      versionId: "Card Issuance 2.4",
    });
  });

  it("requires the caller's user token", async () => {
    const action = vi.fn<RunRovoAssessmentAction>();
    const server = createServer(action);

    const response = await server.inject({
      headers: { authorization: "Bearer fit" },
      method: "POST",
      payload: { projectKey: "PAY", versionId: "10001" },
      url: "/rovo/release-assessment",
    });

    expect(response.statusCode).toBe(401);
    expect(action).not.toHaveBeenCalled();
  });
});

describe("Jira site URL resolver", () => {
  it("returns the HTTPS site origin from server info", async () => {
    const resolve = createJiraSiteUrlResolver({
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ baseUrl: "https://conforge-test.atlassian.net/" }), {
            status: 200,
          }),
      ),
    });

    await expect(
      resolve({ apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1", userToken: "t" }),
    ).resolves.toBe("https://conforge-test.atlassian.net");
  });

  it("fails safely when Jira cannot be reached", async () => {
    const resolve = createJiraSiteUrlResolver({
      fetch: vi.fn(async () => new Response("{}", { status: 500 })),
    });

    await expect(
      resolve({ apiBaseUrl: "https://api.atlassian.com/ex/jira/cloud-1", userToken: "t" }),
    ).rejects.toMatchObject({ code: "JIRA_SITE_UNAVAILABLE" });
  });
});
