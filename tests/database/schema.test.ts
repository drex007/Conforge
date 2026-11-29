import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { appInstallations } from "../../apps/api/src/database/schema/index.js";

describe("database schema", () => {
  it("defines the Forge installation tenant boundary", () => {
    expect(getTableName(appInstallations)).toBe("app_installations");
    expect(appInstallations.id.notNull).toBe(true);
    expect(appInstallations.forgeInstallationId.notNull).toBe(true);
    expect(appInstallations.cloudId.notNull).toBe(true);
  });
});
