import { randomUUID } from "node:crypto";

import type {
  ReleaseEventScope,
  ReleaseEventStore,
  StoredReleaseEvent,
} from "../../apps/api/src/release-events/store.js";

interface ScopedEvent extends StoredReleaseEvent {
  installationRecordId: string;
}

/** In-memory implementation of the release event store contract used by service tests. */
export function createMemoryReleaseEventStore(
  now: () => Date = () => new Date(),
): ReleaseEventStore & { events: ScopedEvent[] } {
  const events: ScopedEvent[] = [];

  function inScope(scope: ReleaseEventScope) {
    return events.filter(
      (event) =>
        event.installationRecordId === scope.installationRecordId &&
        event.projectId === scope.projectId &&
        event.versionId === scope.versionId,
    );
  }

  function strip(event: ScopedEvent): StoredReleaseEvent {
    const copy: Partial<ScopedEvent> = structuredClone(event);
    delete copy.installationRecordId;
    return copy as StoredReleaseEvent;
  }

  return {
    events,

    async appendEvent(scope, input) {
      const timeline = inScope(scope);
      const existing = timeline.find((event) => event.requestId === input.requestId);

      if (existing) {
        return existing.requestFingerprint === input.requestFingerprint
          ? { event: strip(existing), status: "DUPLICATE" }
          : { status: "REQUEST_REUSED" };
      }

      const currentRevision = timeline.length;

      if (
        currentRevision !== input.expectedRevision ||
        (input.eventType === "OUTCOME" && timeline.some((event) => event.eventType === "OUTCOME"))
      ) {
        return { currentRevision, status: "CONFLICT" };
      }

      const event: ScopedEvent = {
        authorAccountId: input.authorAccountId,
        createdAt: now(),
        eventType: input.eventType,
        id: randomUUID(),
        installationRecordId: scope.installationRecordId,
        payload: structuredClone(input.payload),
        projectId: scope.projectId,
        requestFingerprint: input.requestFingerprint,
        requestId: input.requestId,
        revision: currentRevision + 1,
        versionId: scope.versionId,
      };
      events.push(event);

      return { event: strip(event), status: "CREATED" };
    },

    async listRecentProjectOutcomes(input) {
      return events
        .filter(
          (event) =>
            event.installationRecordId === input.installationRecordId &&
            event.projectId === input.projectId &&
            event.eventType === "OUTCOME" &&
            event.versionId !== input.excludeVersionId,
        )
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
        .slice(0, input.limit)
        .map(strip);
    },

    async listVersionEvents(scope) {
      return inScope(scope)
        .sort((left, right) => left.revision - right.revision)
        .map(strip);
    },
  };
}
