import { describe, expect, it } from "vitest";

import {
  parseProjectVersionsResponse,
  selectDefaultVersion,
  selectableVersions,
  type ReleaseVersion,
} from "../../apps/frontend/src/releases.js";
import { listProjectVersionsResponseSchema } from "../../packages/contracts/src/index.js";

function version(overrides: Partial<ReleaseVersion> = {}): ReleaseVersion {
  return {
    archived: false,
    id: "10001",
    name: "Payments 2.0",
    projectId: "10000",
    projectKey: "PAY",
    releaseDate: null,
    released: false,
    ...overrides,
  };
}

describe("frontend release data", () => {
  it("parses API data that satisfies the shared release contract", () => {
    const result = parseProjectVersionsResponse({
      versions: [
        version({ releaseDate: "2026-12-12" }),
        version({ id: "10002", name: "Payments 1.0", released: true }),
      ],
    });

    expect(listProjectVersionsResponseSchema.parse(result)).toEqual(result);
  });

  it("rejects malformed and duplicate versions", () => {
    expect(() =>
      parseProjectVersionsResponse({
        versions: [version({ releaseDate: "2026-02-31" })],
      }),
    ).toThrow("invalid release date");

    expect(() => parseProjectVersionsResponse({ versions: [version(), version()] })).toThrow(
      "duplicate release versions",
    );
  });

  it("hides archived versions from release selection", () => {
    expect(
      selectableVersions([
        version({ archived: true, id: "archived" }),
        version({ id: "visible" }),
      ]).map((item) => item.id),
    ).toEqual(["visible"]);
  });

  it("defaults to the closest dated unreleased version", () => {
    const selected = selectDefaultVersion(
      [
        version({ id: "past", releaseDate: "2026-10-01" }),
        version({ id: "closest", releaseDate: "2026-12-03" }),
        version({ id: "later", releaseDate: "2027-02-01" }),
        version({ id: "released", releaseDate: "2026-11-30", released: true }),
        version({ archived: true, id: "archived", releaseDate: "2026-11-29" }),
      ],
      new Date("2026-11-29T00:00:00Z"),
    );

    expect(selected?.id).toBe("closest");
  });

  it("falls back to the first unreleased version and then the first released version", () => {
    const unreleased = version({ id: "undated" });
    const released = version({ id: "released", released: true });

    expect(selectDefaultVersion([released, unreleased])?.id).toBe("undated");
    expect(selectDefaultVersion([released])?.id).toBe("released");
    expect(selectDefaultVersion([version({ archived: true })])).toBeNull();
  });
});
