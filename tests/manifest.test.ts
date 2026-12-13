import { readFile } from "node:fs/promises";

import { parse } from "yaml";
import { describe, expect, it } from "vitest";

import {
  FORGE_MODULE_KEYS,
  FORGE_ROVO_ACTION_KEY,
  FORGE_ROVO_ENDPOINT_KEY,
  FORGE_ROVO_HISTORY_ACTION_KEY,
  FORGE_ROVO_HISTORY_ENDPOINT_KEY,
  FORGE_UI_ENDPOINT_KEY,
} from "../apps/api/src/auth/forge-fit.js";

interface Manifest {
  app: { rovo: { description: string; keywords: string[]; tag: string } };
  modules: {
    action: Array<{ actionVerb: string; description: string; endpoint: string; key: string }>;
    endpoint: Array<{ key: string; route?: { path: string } }>;
    "rovo:agent": Array<{ actions: string[]; key: string; name: string }>;
    "rovo:mcp": Array<{ key: string; name: string; tools: string[] }>;
  };
  permissions: { scopes: string[] };
  remotes: Array<{ key: string }>;
  resources: Array<{ key: string }>;
}

const manifest = parse(
  await readFile(new URL("../manifest.yml", import.meta.url), "utf8"),
) as Manifest;

describe("Forge manifest", () => {
  it("declares app.rovo metadata within the documented limits", () => {
    const { rovo } = manifest.app;

    expect(rovo.tag.length).toBeLessThanOrEqual(8);
    expect(rovo.description.length).toBeLessThanOrEqual(100);
    expect(rovo.keywords.join("").length).toBeLessThanOrEqual(50);
  });

  it("uses each extension key only once across modules, remotes and resources", () => {
    const keys = [
      ...Object.values(manifest.modules).flatMap((entries) =>
        (entries as Array<{ key: string }>).map((entry) => entry.key),
      ),
      ...manifest.remotes.map((remote) => remote.key),
      ...manifest.resources.map((resource) => resource.key),
    ];

    expect(keys.length).toBe(new Set(keys).size);
  });

  it("accepts Forge tokens only for modules the manifest declares", () => {
    const declared = new Set(
      Object.values(manifest.modules).flatMap((entries) =>
        (entries as Array<{ key: string }>).map((entry) => entry.key),
      ),
    );

    for (const key of FORGE_MODULE_KEYS) {
      expect(declared.has(key), key).toBe(true);
    }
  });

  it("keeps action descriptions within the Forge 255-character limit", () => {
    for (const action of manifest.modules.action) {
      expect(action.description.length, action.key).toBeLessThanOrEqual(255);
    }
  });

  it("exposes only read-only, declared actions through the agent and MCP server", () => {
    const actions = new Map(manifest.modules.action.map((action) => [action.key, action]));
    const [mcp] = manifest.modules["rovo:mcp"];
    const [agent] = manifest.modules["rovo:agent"];

    expect(manifest.modules["rovo:mcp"]).toHaveLength(1);
    expect(mcp?.name.length).toBeLessThanOrEqual(30);
    expect(agent?.name.length).toBeLessThanOrEqual(30);

    for (const key of [...(mcp?.tools ?? []), ...(agent?.actions ?? [])]) {
      expect(actions.get(key)?.actionVerb).toBe("GET");
    }
  });

  it("routes each action to an endpoint the API accepts and serves", () => {
    const endpoints = new Map(
      manifest.modules.endpoint.map((endpoint) => [endpoint.key, endpoint]),
    );
    const accepted = [
      FORGE_UI_ENDPOINT_KEY,
      FORGE_ROVO_ENDPOINT_KEY,
      FORGE_ROVO_HISTORY_ENDPOINT_KEY,
    ];

    expect([...endpoints.keys()].sort()).toEqual([...accepted].sort());
    expect(manifest.modules.action.map((action) => action.key).sort()).toEqual(
      [FORGE_ROVO_ACTION_KEY, FORGE_ROVO_HISTORY_ACTION_KEY].sort(),
    );
    expect(
      Object.fromEntries(
        manifest.modules.action.map((action) => [
          action.key,
          endpoints.get(action.endpoint)?.route?.path,
        ]),
      ),
    ).toEqual({
      "get-release-assessment": "rovo/release-assessment",
      "get-release-history": "rovo/release-history",
    });
  });

  it("requests read:jira-user so the timeline can show decision authors", () => {
    expect(manifest.permissions.scopes).toContain("read:jira-user");
  });

  it("requests the Teamwork Graph scopes for every queried object type", () => {
    expect(manifest.permissions.scopes).toEqual(
      expect.arrayContaining([
        "read:graph:deployment:external",
        "read:graph:issue:jira",
        "read:graph:pull-request:external",
        "read:graph:user:atlassian",
      ]),
    );
  });
});
