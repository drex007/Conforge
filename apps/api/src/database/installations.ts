import type { InstallationRegistration, RegisterInstallation } from "../auth/plugin.js";
import type { ConforgeDatabase } from "./orm.js";
import { appInstallations } from "./schema/index.js";

export function createInstallationRegistrar(database: ConforgeDatabase): RegisterInstallation {
  return async (installation: InstallationRegistration) => {
    const now = new Date();

    await database
      .insert(appInstallations)
      .values({
        cloudId: installation.cloudId,
        forgeInstallationId: installation.forgeInstallationId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: {
          cloudId: installation.cloudId,
          updatedAt: now,
        },
        target: appInstallations.forgeInstallationId,
      });
  };
}
