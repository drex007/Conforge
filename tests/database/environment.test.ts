import { describe, expect, it } from "vitest";

import { parseEnvironment } from "../../apps/api/src/config/environment.js";

describe("API environment", () => {
  it("parses a PostgreSQL configuration", () => {
    const environment = parseEnvironment({
      DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
      NODE_ENV: "test",
    });

    expect(environment).toMatchObject({
      API_PORT: 3001,
      DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
      NODE_ENV: "test",
    });
  });

  it("rejects a non-PostgreSQL database URL", () => {
    expect(() =>
      parseEnvironment({
        DATABASE_URL: "mysql://localhost/conforge",
      }),
    ).toThrow("Expected a PostgreSQL connection URL");
  });
});
