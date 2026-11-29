import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  enableTheme: vi.fn(),
  getContext: vi.fn(),
  invokeRemote: vi.fn(),
}));

vi.mock("@forge/bridge", () => ({
  invokeRemote: bridge.invokeRemote,
  view: {
    getContext: bridge.getContext,
    theme: { enable: bridge.enableTheme },
  },
}));

import { loadForgeShell } from "../../apps/frontend/src/forge/client.js";

const forgeContext = {
  accountId: "account-1",
  cloudId: "cloud-1",
  extension: { project: { id: "10000", key: "PAY", type: "software" } },
  siteUrl: "https://example.atlassian.net",
};

const release = {
  archived: false,
  id: "10001",
  name: "Payments 2.0",
  projectId: "10000",
  projectKey: "PAY",
  releaseDate: "2026-12-12",
  released: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  bridge.enableTheme.mockResolvedValue(undefined);
  bridge.getContext.mockResolvedValue(forgeContext);
});

describe("Forge release client", () => {
  it("establishes a session and loads versions for the context project", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({ body: { versions: [release] }, status: 200 });

    await expect(loadForgeShell()).resolves.toMatchObject({
      apiStatus: "connected",
      context: { cloudId: "cloud-1", project: { id: "10000", key: "PAY" } },
      versions: [release],
    });
    expect(bridge.enableTheme).toHaveBeenCalledOnce();
    expect(bridge.invokeRemote).toHaveBeenNthCalledWith(1, {
      method: "GET",
      path: "/api/session",
    });
    expect(bridge.invokeRemote).toHaveBeenNthCalledWith(2, {
      method: "GET",
      path: "/api/projects/PAY/versions",
    });
  });

  it("rejects versions that do not belong to the context project", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({
        body: { versions: [{ ...release, projectId: "20000", projectKey: "OTHER" }] },
        status: 200,
      });

    await expect(loadForgeShell()).rejects.toThrow(
      "The Jira project and release contexts do not match",
    );
  });

  it("turns Jira permission failures into a useful page message", async () => {
    bridge.invokeRemote
      .mockResolvedValueOnce({
        body: { cloudId: "cloud-1", status: "authenticated" },
        status: 200,
      })
      .mockResolvedValueOnce({ body: {}, status: 403 });

    await expect(loadForgeShell()).rejects.toThrow(
      "You do not have permission to browse releases in this Jira project.",
    );
  });
});
