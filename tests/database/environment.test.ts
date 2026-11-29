import { describe, expect, it } from "vitest";

import { parseEnvironment } from "../../apps/api/src/config/environment.js";

describe("API environment", () => {
  it("parses a PostgreSQL configuration", () => {
    const environment = parseEnvironment({
      DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
      FORGE_APP_ID: "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000",
      FORGE_ENVIRONMENT_ID:
        "ari:cloud:ecosystem::environment/00000000-0000-0000-0000-000000000000/11111111-1111-1111-1111-111111111111",
      NODE_ENV: "test",
    });

    expect(environment).toMatchObject({
      API_HOST: "0.0.0.0",
      API_PORT: 3001,
      DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
      FORGE_APP_ID: "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000",
      FORGE_ENVIRONMENT_ID:
        "ari:cloud:ecosystem::environment/00000000-0000-0000-0000-000000000000/11111111-1111-1111-1111-111111111111",
      LOG_LEVEL: "info",
      NODE_ENV: "test",
    });
  });

  it("rejects a non-PostgreSQL database URL", () => {
    expect(() =>
      parseEnvironment({
        DATABASE_URL: "mysql://localhost/conforge",
        FORGE_APP_ID: "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000",
        FORGE_ENVIRONMENT_ID:
          "ari:cloud:ecosystem::environment/00000000-0000-0000-0000-000000000000/11111111-1111-1111-1111-111111111111",
      }),
    ).toThrow("Expected a PostgreSQL connection URL");
  });

  it("requires the trusted Forge app ID", () => {
    expect(() =>
      parseEnvironment({
        DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
      }),
    ).toThrow();
  });

  it("requires the trusted Forge environment ID", () => {
    expect(() =>
      parseEnvironment({
        DATABASE_URL: "postgresql://conforge:secret@localhost:5432/conforge_dev",
        FORGE_APP_ID: "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000",
      }),
    ).toThrow();
  });
});
