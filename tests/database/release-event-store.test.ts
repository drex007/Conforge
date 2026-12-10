import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { getTableName } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabasePool } from "../../apps/api/src/database/client.js";
import { createInstallationRegistrar } from "../../apps/api/src/database/installations.js";
import { createDatabase, type ConforgeDatabase } from "../../apps/api/src/database/orm.js";
import { releaseEvents } from "../../apps/api/src/database/schema/index.js";
import {
  createPostgresReleaseEventStore,
  type ReleaseEventScope,
  type ReleaseEventStore,
} from "../../apps/api/src/release-events/store.js";
import { createMemoryReleaseEventStore } from "../support/memory-release-event-store.js";

describe("release event schema", () => {
  it("defines an append-only, tenant-scoped release_events table", () => {
    expect(getTableName(releaseEvents)).toBe("release_events");
    expect(releaseEvents.installationId.notNull).toBe(true);
    expect(releaseEvents.revision.notNull).toBe(true);
    expect(releaseEvents.requestId.notNull).toBe(true);
    expect(releaseEvents.requestFingerprint.notNull).toBe(true);
  });
});

function appendInput(requestId: string, expectedRevision: number, fingerprint = "fingerprint-a") {
  return {
    authorAccountId: "account-1",
    eventType: "DECISION" as const,
    expectedRevision,
    payload: { decision: "HOLD", reason: "Blocked by PLAT-1" },
    requestFingerprint: fingerprint,
    requestId,
  };
}

/** Behaviour every ReleaseEventStore implementation must share. */
function describeStoreContract(
  name: string,
  setup: () => Promise<{ scope: () => ReleaseEventScope; store: ReleaseEventStore }>,
) {
  describe(name, () => {
    let store: ReleaseEventStore;
    let scope: () => ReleaseEventScope;

    beforeAll(async () => {
      ({ scope, store } = await setup());
    });

    it("appends sequential revisions and returns them in order", async () => {
      const versionScope = scope();
      const first = await store.appendEvent(versionScope, appendInput(randomUUID(), 0));
      const second = await store.appendEvent(versionScope, appendInput(randomUUID(), 1));

      expect(first).toMatchObject({ event: { revision: 1 }, status: "CREATED" });
      expect(second).toMatchObject({ event: { revision: 2 }, status: "CREATED" });
      expect((await store.listVersionEvents(versionScope)).map((event) => event.revision)).toEqual([
        1, 2,
      ]);
    });

    it("returns the original event for an identical retry", async () => {
      const versionScope = scope();
      const requestId = randomUUID();
      const created = await store.appendEvent(versionScope, appendInput(requestId, 0));
      const retried = await store.appendEvent(versionScope, appendInput(requestId, 0));

      expect(retried.status).toBe("DUPLICATE");
      expect(retried.status === "DUPLICATE" && created.status === "CREATED").toBe(true);
      if (retried.status === "DUPLICATE" && created.status === "CREATED") {
        expect(retried.event.id).toBe(created.event.id);
      }
      expect(await store.listVersionEvents(versionScope)).toHaveLength(1);
    });

    it("rejects a reused request ID with different input", async () => {
      const versionScope = scope();
      const requestId = randomUUID();
      await store.appendEvent(versionScope, appendInput(requestId, 0, "fingerprint-a"));

      await expect(
        store.appendEvent(versionScope, appendInput(requestId, 1, "fingerprint-b")),
      ).resolves.toEqual({ status: "REQUEST_REUSED" });
    });

    it("reports the current revision for a stale write", async () => {
      const versionScope = scope();
      await store.appendEvent(versionScope, appendInput(randomUUID(), 0));

      await expect(store.appendEvent(versionScope, appendInput(randomUUID(), 0))).resolves.toEqual({
        currentRevision: 1,
        status: "CONFLICT",
      });
    });

    it("lets only one of two competing writers succeed", async () => {
      const versionScope = scope();
      const results = await Promise.all([
        store.appendEvent(versionScope, appendInput(randomUUID(), 0)),
        store.appendEvent(versionScope, appendInput(randomUUID(), 0)),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual(["CONFLICT", "CREATED"]);
    });

    it("allows one outcome per version and lists recent outcomes excluding a version", async () => {
      const first = scope();
      const second = { ...scope(), projectId: first.projectId };
      const outcome = {
        ...appendInput(randomUUID(), 0),
        eventType: "OUTCOME" as const,
        payload: { areaTags: ["conforge-area-card-issuance"] },
      };

      await store.appendEvent(first, outcome);
      await expect(
        store.appendEvent(first, { ...outcome, expectedRevision: 1, requestId: randomUUID() }),
      ).resolves.toMatchObject({ status: "CONFLICT" });
      await store.appendEvent(second, { ...outcome, requestId: randomUUID() });

      const recent = await store.listRecentProjectOutcomes({
        excludeVersionId: second.versionId,
        installationRecordId: first.installationRecordId,
        limit: 50,
        projectId: first.projectId,
      });

      expect(recent.map((event) => event.versionId)).toEqual([first.versionId]);
    });
  });
}

describeStoreContract("in-memory release event store", async () => {
  const store = createMemoryReleaseEventStore();
  let counter = 0;

  return {
    scope: () => {
      counter += 1;
      return {
        installationRecordId: "installation-1",
        projectId: "10000",
        versionId: `v${counter}`,
      };
    },
    store,
  };
});

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testDatabaseUrl)("PostgreSQL release event store", () => {
  const pool = testDatabaseUrl ? createDatabasePool(testDatabaseUrl, { max: 4 }) : null;
  let database: ConforgeDatabase;

  afterAll(async () => {
    await pool?.end();
  });

  describeStoreContract("contract", async () => {
    if (!pool) {
      throw new Error("TEST_DATABASE_URL is required");
    }

    database = createDatabase(pool);
    await migrate(database, {
      migrationsFolder: fileURLToPath(new URL("../../migrations", import.meta.url)),
    });

    const installation = await createInstallationRegistrar(database)({
      cloudId: "test-cloud",
      forgeInstallationId: `ari:cloud:ecosystem::installation/${randomUUID()}`,
    });
    const projectId = `project-${randomUUID()}`;

    return {
      scope: () => ({
        installationRecordId: installation.id,
        projectId,
        versionId: randomUUID(),
      }),
      store: createPostgresReleaseEventStore(database),
    };
  });
});
