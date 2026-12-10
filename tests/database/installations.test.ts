import { describe, expect, it, vi } from "vitest";

import { createInstallationRegistrar } from "../../apps/api/src/database/installations.js";
import type { ConforgeDatabase } from "../../apps/api/src/database/orm.js";
import { appInstallations } from "../../apps/api/src/database/schema/index.js";

describe("installation registration", () => {
  it("upserts the signed installation ID and cloud ID", async () => {
    const returning = vi.fn(async () => [{ id: "installation-record-1" }]);
    const onConflictDoUpdate = vi.fn(() => ({ returning }));
    const values = vi.fn(() => ({ onConflictDoUpdate }));
    const insert = vi.fn(() => ({ values }));
    const database = { insert } as unknown as ConforgeDatabase;
    const registerInstallation = createInstallationRegistrar(database);

    const installation = await registerInstallation({
      cloudId: "cloud-1",
      forgeInstallationId: "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
    });

    expect(insert).toHaveBeenCalledWith(appInstallations);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        cloudId: "cloud-1",
        forgeInstallationId:
          "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333",
        updatedAt: expect.any(Date),
      }),
    );
    expect(onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({ cloudId: "cloud-1", updatedAt: expect.any(Date) }),
        target: appInstallations.forgeInstallationId,
      }),
    );
    expect(returning).toHaveBeenCalledWith({ id: appInstallations.id });
    expect(installation).toEqual({ id: "installation-record-1" });
  });
});
