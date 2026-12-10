import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ createHistory: vi.fn() }));

vi.mock("@forge/bridge", () => ({ view: { createHistory: bridge.createHistory } }));

import {
  createReleaseRouter,
  versionIdFromPath,
  versionPath,
} from "../../apps/frontend/src/routing.js";

describe("release routing", () => {
  beforeEach(() => {
    bridge.createHistory.mockReset();
  });

  it.each([
    ["/versions/10001", "10001"],
    ["/versions/10001/", "10001"],
    ["/", null],
    ["/versions/", null],
    ["/versions/1/extra", null],
    ["/versions/%E0%A4%A", null],
  ])("reads %s as %s", (path, expected) => {
    expect(versionIdFromPath(path)).toBe(expected);
  });

  it("encodes version paths", () => {
    expect(versionPath("10 01")).toBe("/versions/10%2001");
  });

  it("reads the deep-linked version and pushes new selections once", async () => {
    const history = { location: { pathname: "/versions/10002" }, push: vi.fn() };
    bridge.createHistory.mockResolvedValue(history);

    const router = await createReleaseRouter();
    router.showVersion("10002");
    router.showVersion("10003");

    expect(router.initialVersionId).toBe("10002");
    expect(history.push).toHaveBeenCalledExactlyOnceWith("/versions/10003");
  });

  it("falls back to in-page selection when the host has no history", async () => {
    bridge.createHistory.mockRejectedValue(new Error("unsupported"));

    const router = await createReleaseRouter();

    expect(router.initialVersionId).toBeNull();
    expect(() => router.showVersion("10001")).not.toThrow();
  });
});
