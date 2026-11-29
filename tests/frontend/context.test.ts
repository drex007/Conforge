import { describe, expect, it } from "vitest";

import { parseForgeContext } from "../../apps/frontend/src/forge/context.js";

describe("Forge project context", () => {
  it("extracts the trusted fields needed by the project page", () => {
    expect(
      parseForgeContext({
        accountId: "account-1",
        cloudId: "cloud-1",
        extension: {
          ignored: "value",
          project: { id: "10000", key: "CONF", type: "software" },
        },
        siteUrl: "https://example.atlassian.net",
      }),
    ).toEqual({
      accountId: "account-1",
      cloudId: "cloud-1",
      project: { id: "10000", key: "CONF", type: "software" },
      siteUrl: "https://example.atlassian.net",
    });
  });

  it("rejects context without a Jira project", () => {
    expect(() =>
      parseForgeContext({
        cloudId: "cloud-1",
        extension: {},
        siteUrl: "https://example.atlassian.net",
      }),
    ).toThrow("Forge context is missing the Jira project");
  });

  it("rejects incomplete project identity", () => {
    expect(() =>
      parseForgeContext({
        cloudId: "cloud-1",
        extension: { project: { id: "10000" } },
        siteUrl: "https://example.atlassian.net",
      }),
    ).toThrow("Forge context is missing project.key");
  });
});
