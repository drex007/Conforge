import { describe, expect, it } from "vitest";

describe("repository tooling", () => {
  it("runs the shared test configuration", () => {
    expect(process.versions.node).toBeDefined();
  });
});
