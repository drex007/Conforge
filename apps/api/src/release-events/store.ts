import { and, asc, desc, eq, ne, sql } from "drizzle-orm";

import type { ConforgeDatabase } from "../database/orm.js";
import { releaseEvents, type ReleaseEventRow } from "../database/schema/index.js";

export type ReleaseEventType = "DECISION" | "OUTCOME";

export interface ReleaseEventScope {
  installationRecordId: string;
  projectId: string;
  versionId: string;
}

export interface StoredReleaseEvent {
  authorAccountId: string;
  createdAt: Date;
  eventType: ReleaseEventType;
  id: string;
  payload: Record<string, unknown>;
  projectId: string;
  requestFingerprint: string;
  requestId: string;
  revision: number;
  versionId: string;
}

export interface AppendReleaseEventInput {
  authorAccountId: string;
  eventType: ReleaseEventType;
  expectedRevision: number;
  payload: Record<string, unknown>;
  requestFingerprint: string;
  requestId: string;
}

export type AppendReleaseEventResult =
  | { event: StoredReleaseEvent; status: "CREATED" }
  | { event: StoredReleaseEvent; status: "DUPLICATE" }
  | { status: "REQUEST_REUSED" }
  | { currentRevision: number; status: "CONFLICT" };

export interface ListRecentOutcomesInput {
  excludeVersionId: string;
  installationRecordId: string;
  limit: number;
  projectId: string;
}

/**
 * Narrow persistence boundary for the append-only release timeline. Implementations must make
 * appends atomic per version: an identical retry returns the original event, a reused request ID
 * with different input is rejected, and a stale expected revision reports the current one.
 */
export interface ReleaseEventStore {
  appendEvent(
    scope: ReleaseEventScope,
    input: AppendReleaseEventInput,
  ): Promise<AppendReleaseEventResult>;
  listRecentProjectOutcomes(input: ListRecentOutcomesInput): Promise<StoredReleaseEvent[]>;
  listVersionEvents(scope: ReleaseEventScope): Promise<StoredReleaseEvent[]>;
}

const UNIQUE_VIOLATION = "23505";

function toStoredEvent(row: ReleaseEventRow): StoredReleaseEvent {
  if (row.eventType !== "DECISION" && row.eventType !== "OUTCOME") {
    throw new Error("Stored release event has an unsupported type");
  }

  return {
    authorAccountId: row.authorAccountId,
    createdAt: row.createdAt,
    eventType: row.eventType,
    id: row.id,
    payload: row.payload,
    projectId: row.projectId,
    requestFingerprint: row.requestFingerprint,
    requestId: row.requestId,
    revision: row.revision,
    versionId: row.versionId,
  };
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  // Drizzle wraps driver errors; walk the cause chain to find the PostgreSQL code.
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth += 1) {
    if ("code" in current && current.code === UNIQUE_VIOLATION) {
      return true;
    }

    current = "cause" in current ? current.cause : undefined;
  }

  return false;
}

function scopeCondition(scope: ReleaseEventScope) {
  return and(
    eq(releaseEvents.installationId, scope.installationRecordId),
    eq(releaseEvents.projectId, scope.projectId),
    eq(releaseEvents.versionId, scope.versionId),
  );
}

export function createPostgresReleaseEventStore(database: ConforgeDatabase): ReleaseEventStore {
  async function attemptAppend(
    scope: ReleaseEventScope,
    input: AppendReleaseEventInput,
  ): Promise<AppendReleaseEventResult> {
    return database.transaction(async (transaction) => {
      // Serialize writers for one version so revision and request checks see a stable timeline.
      await transaction.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope.installationRecordId}:${scope.projectId}:${scope.versionId}`}, 0))`,
      );

      const [existing] = await transaction
        .select()
        .from(releaseEvents)
        .where(and(scopeCondition(scope), eq(releaseEvents.requestId, input.requestId)))
        .limit(1);

      if (existing) {
        return existing.requestFingerprint === input.requestFingerprint
          ? { event: toStoredEvent(existing), status: "DUPLICATE" as const }
          : { status: "REQUEST_REUSED" as const };
      }

      const [latest] = await transaction
        .select({ revision: releaseEvents.revision })
        .from(releaseEvents)
        .where(scopeCondition(scope))
        .orderBy(desc(releaseEvents.revision))
        .limit(1);
      const currentRevision = latest?.revision ?? 0;

      if (currentRevision !== input.expectedRevision) {
        return { currentRevision, status: "CONFLICT" as const };
      }

      const [inserted] = await transaction
        .insert(releaseEvents)
        .values({
          authorAccountId: input.authorAccountId,
          eventType: input.eventType,
          installationId: scope.installationRecordId,
          payload: input.payload,
          projectId: scope.projectId,
          requestFingerprint: input.requestFingerprint,
          requestId: input.requestId,
          revision: currentRevision + 1,
          versionId: scope.versionId,
        })
        .returning();

      if (!inserted) {
        throw new Error("PostgreSQL did not return the inserted release event");
      }

      return { event: toStoredEvent(inserted), status: "CREATED" as const };
    });
  }

  async function currentRevision(scope: ReleaseEventScope): Promise<number> {
    const [latest] = await database
      .select({ revision: releaseEvents.revision })
      .from(releaseEvents)
      .where(scopeCondition(scope))
      .orderBy(desc(releaseEvents.revision))
      .limit(1);

    return latest?.revision ?? 0;
  }

  return {
    async appendEvent(scope, input) {
      try {
        return await attemptAppend(scope, input);
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error;
        }

        // A constraint still guards against writers that bypass the advisory lock, such as a
        // second outcome for the same version. Report it as a conflict on the current timeline.
        return { currentRevision: await currentRevision(scope), status: "CONFLICT" };
      }
    },

    async listRecentProjectOutcomes(input) {
      const rows = await database
        .select()
        .from(releaseEvents)
        .where(
          and(
            eq(releaseEvents.installationId, input.installationRecordId),
            eq(releaseEvents.projectId, input.projectId),
            eq(releaseEvents.eventType, "OUTCOME"),
            ne(releaseEvents.versionId, input.excludeVersionId),
          ),
        )
        .orderBy(desc(releaseEvents.createdAt), desc(releaseEvents.id))
        .limit(input.limit);

      return rows.map(toStoredEvent);
    },

    async listVersionEvents(scope) {
      const rows = await database
        .select()
        .from(releaseEvents)
        .where(scopeCondition(scope))
        .orderBy(asc(releaseEvents.revision));

      return rows.map(toStoredEvent);
    },
  };
}
