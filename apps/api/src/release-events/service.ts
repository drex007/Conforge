import { createHash } from "node:crypto";

import type {
  DecisionEvent,
  OutcomeEvent,
  OutcomePreview,
  RecordDecisionRequest,
  RecordOutcomeRequest,
  ReleaseEvent,
  ReleaseTimeline,
  WriteEventResponse,
} from "@conforge/contracts";
import { collectProjectVisibleAreaTags } from "@conforge/readiness";

import type { LoadReleaseAssessment } from "../assessment/service.js";
import { AppError } from "../errors/app-error.js";
import type { LoadJiraReleaseVersion, LoadJiraReleaseWork } from "../jira/release-work.js";
import type { ResolveUserNames } from "../jira/users.js";
import type {
  AppendReleaseEventResult,
  ReleaseEventScope,
  ReleaseEventStore,
  StoredReleaseEvent,
} from "./store.js";

export interface ReleaseCallerContext {
  accountId: string | undefined;
  apiBaseUrl: string;
  canAdministerProject: boolean;
  cloudId: string;
  installationRecordId: string;
  siteUrl: string | undefined;
  userToken: string;
}

export interface ReleaseTarget {
  projectKey: string;
  versionId: string;
}

export interface ReleaseTimelineService {
  getTimeline(caller: ReleaseCallerContext, target: ReleaseTarget): Promise<ReleaseTimeline>;
  previewOutcome(caller: ReleaseCallerContext, target: ReleaseTarget): Promise<OutcomePreview>;
  recordDecision(
    caller: ReleaseCallerContext,
    request: RecordDecisionRequest,
  ): Promise<WriteEventResponse>;
  recordOutcome(
    caller: ReleaseCallerContext,
    request: RecordOutcomeRequest,
  ): Promise<WriteEventResponse>;
}

export interface ReleaseTimelineServiceDependencies {
  loadJiraReleaseVersion: LoadJiraReleaseVersion;
  loadJiraReleaseWork: LoadJiraReleaseWork;
  loadReleaseAssessment: LoadReleaseAssessment;
  resolveUserNames?: ResolveUserNames;
  store: ReleaseEventStore;
}

/** Stable SHA-256 of a request body with sorted keys, used to detect reused request IDs. */
export function fingerprintRequest(value: Record<string, unknown>): string {
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))),
  );

  return createHash("sha256").update(canonical).digest("hex");
}

function stringField(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];

  if (typeof value !== "string") {
    throw new Error(`Stored release event is missing ${key}`);
  }

  return value;
}

export function toDecisionEvent(
  event: StoredReleaseEvent,
  displayName: string | undefined,
): DecisionEvent {
  const decision = stringField(event.payload, "decision");
  const assessmentStatus = stringField(event.payload, "assessmentStatus");

  if (decision !== "SHIP" && decision !== "HOLD") {
    throw new Error("Stored decision has an unsupported choice");
  }

  if (
    assessmentStatus !== "BLOCKED" &&
    assessmentStatus !== "NEEDS_REVIEW" &&
    assessmentStatus !== "READY"
  ) {
    throw new Error("Stored decision has an unsupported assessment status");
  }

  return {
    acknowledgedRisk: event.payload.acknowledgedRisk === true,
    assessmentCheckedAt: stringField(event.payload, "assessmentCheckedAt"),
    assessmentStatus,
    author: { accountId: event.authorAccountId, ...(displayName ? { displayName } : {}) },
    createdAt: event.createdAt.toISOString(),
    decision,
    eventType: "DECISION",
    id: event.id,
    reason: stringField(event.payload, "reason"),
    requestId: event.requestId,
    revision: event.revision,
  };
}

export function toOutcomeEvent(
  event: StoredReleaseEvent,
  displayName: string | undefined,
): OutcomeEvent {
  const outcome = stringField(event.payload, "outcome");
  const areaTags = event.payload.areaTags;

  if (outcome !== "SUCCEEDED" && outcome !== "ISSUES_OBSERVED" && outcome !== "ROLLED_BACK") {
    throw new Error("Stored outcome has an unsupported status");
  }

  if (!Array.isArray(areaTags) || areaTags.some((tag) => typeof tag !== "string")) {
    throw new Error("Stored outcome has invalid area tags");
  }

  return {
    areaTags: areaTags as string[],
    author: { accountId: event.authorAccountId, ...(displayName ? { displayName } : {}) },
    createdAt: event.createdAt.toISOString(),
    eventType: "OUTCOME",
    id: event.id,
    lesson: stringField(event.payload, "lesson"),
    observation: stringField(event.payload, "observation"),
    outcome,
    requestId: event.requestId,
    revision: event.revision,
    shipDecisionEventId: stringField(event.payload, "shipDecisionEventId"),
  };
}

function toReleaseEvent(event: StoredReleaseEvent, names: Map<string, string>): ReleaseEvent {
  const displayName = names.get(event.authorAccountId);

  return event.eventType === "DECISION"
    ? toDecisionEvent(event, displayName)
    : toOutcomeEvent(event, displayName);
}

interface TimelineState {
  hasOutcome: boolean;
  latestDecision: StoredReleaseEvent | undefined;
  revision: number;
}

function timelineState(events: StoredReleaseEvent[]): TimelineState {
  const decisions = events.filter((event) => event.eventType === "DECISION");

  return {
    hasOutcome: events.some((event) => event.eventType === "OUTCOME"),
    latestDecision: decisions.at(-1),
    revision: events.at(-1)?.revision ?? 0,
  };
}

function canRecordOutcome(state: TimelineState, released: boolean): boolean {
  return released && !state.hasOutcome && state.latestDecision?.payload.decision === "SHIP";
}

function requireAuthor(caller: ReleaseCallerContext): string {
  if (!caller.accountId) {
    throw new AppError(
      "FORGE_USER_AUTH_REQUIRED",
      "A signed-in Jira user is required to record release history",
      401,
    );
  }

  return caller.accountId;
}

function revisionConflict(currentRevision: number): AppError {
  return new AppError(
    "REVISION_CONFLICT",
    "The release timeline changed. Review the latest history and try again.",
    409,
    { currentRevision },
  );
}

function timelineComplete(): AppError {
  return new AppError(
    "TIMELINE_COMPLETE",
    "An outcome has already been recorded, so this release timeline is complete",
    409,
  );
}

function writeResponse(
  result: AppendReleaseEventResult,
  convert: (event: StoredReleaseEvent) => ReleaseEvent,
): WriteEventResponse {
  switch (result.status) {
    case "CREATED":
    case "DUPLICATE":
      return { event: convert(result.event), revision: result.event.revision };
    case "REQUEST_REUSED":
      throw new AppError(
        "REQUEST_ID_REUSED",
        "This request ID was already used for a different release record",
        409,
      );
    case "CONFLICT":
      throw revisionConflict(result.currentRevision);
  }
}

/** Rejects a write body whose release does not match the route it was sent to. */
export function assertTarget(request: ReleaseTarget, target: ReleaseTarget): void {
  if (target.projectKey !== request.projectKey || target.versionId !== request.versionId) {
    throw new AppError(
      "INVALID_RELEASE_RECORD",
      "The request does not match the selected release",
      400,
    );
  }
}

export function createReleaseTimelineService(
  dependencies: ReleaseTimelineServiceDependencies,
): ReleaseTimelineService {
  const { store } = dependencies;

  function scopeFor(caller: ReleaseCallerContext, projectId: string, versionId: string) {
    return {
      installationRecordId: caller.installationRecordId,
      projectId,
      versionId,
    } satisfies ReleaseEventScope;
  }

  async function names(caller: ReleaseCallerContext, events: StoredReleaseEvent[]) {
    if (!dependencies.resolveUserNames) {
      return new Map<string, string>();
    }

    return dependencies.resolveUserNames({
      accountIds: events.map((event) => event.authorAccountId),
      apiBaseUrl: caller.apiBaseUrl,
      userToken: caller.userToken,
    });
  }

  async function duplicateOf(
    events: StoredReleaseEvent[],
    requestId: string,
    fingerprint: string,
    caller: ReleaseCallerContext,
  ): Promise<WriteEventResponse | null> {
    const existing = events.find((event) => event.requestId === requestId);

    if (!existing) {
      return null;
    }

    if (existing.requestFingerprint !== fingerprint) {
      throw new AppError(
        "REQUEST_ID_REUSED",
        "This request ID was already used for a different release record",
        409,
      );
    }

    const authorNames = await names(caller, [existing]);
    return { event: toReleaseEvent(existing, authorNames), revision: existing.revision };
  }

  return {
    async getTimeline(caller, target) {
      const release = await dependencies.loadJiraReleaseVersion({
        apiBaseUrl: caller.apiBaseUrl,
        projectKey: target.projectKey,
        userToken: caller.userToken,
        versionId: target.versionId,
      });
      const events = await store.listVersionEvents(scopeFor(caller, release.projectId, release.id));
      const state = timelineState(events);
      const authorNames = await names(caller, events);

      return {
        events: events.map((event) => toReleaseEvent(event, authorNames)),
        permissions: {
          canRecordDecision: caller.canAdministerProject && !state.hasOutcome,
          canRecordOutcome:
            caller.canAdministerProject && canRecordOutcome(state, release.released),
        },
        projectId: release.projectId,
        revision: state.revision,
        versionId: release.id,
      };
    },

    async previewOutcome(caller, target) {
      const releaseWork = await dependencies.loadJiraReleaseWork({
        apiBaseUrl: caller.apiBaseUrl,
        projectKey: target.projectKey,
        userToken: caller.userToken,
        versionId: target.versionId,
      });

      return {
        areaTags: collectProjectVisibleAreaTags(releaseWork.issues),
        released: releaseWork.release.released,
      };
    },

    async recordDecision(caller, request) {
      const authorAccountId = requireAuthor(caller);
      const fingerprint = fingerprintRequest(request);
      const release = await dependencies.loadJiraReleaseVersion({
        apiBaseUrl: caller.apiBaseUrl,
        projectKey: request.projectKey,
        userToken: caller.userToken,
        versionId: request.versionId,
      });
      const scope = scopeFor(caller, release.projectId, release.id);
      const events = await store.listVersionEvents(scope);
      const duplicate = await duplicateOf(events, request.requestId, fingerprint, caller);

      if (duplicate) {
        return duplicate;
      }

      const state = timelineState(events);

      if (state.hasOutcome) {
        throw timelineComplete();
      }

      if (state.revision !== request.expectedRevision) {
        throw revisionConflict(state.revision);
      }

      if (!caller.siteUrl) {
        throw new AppError("FORGE_SITE_CONTEXT_REQUIRED", "Jira site context is required", 400);
      }

      // Re-read the evidence so the stored status reflects what was true at write time.
      const assessment = await dependencies.loadReleaseAssessment({
        apiBaseUrl: caller.apiBaseUrl,
        cloudId: caller.cloudId,
        projectKey: request.projectKey,
        siteUrl: caller.siteUrl,
        userToken: caller.userToken,
        versionId: request.versionId,
      });
      const acknowledgementRequired =
        request.decision === "SHIP" && assessment.readiness !== "READY";

      if (assessment.readiness !== request.expectedAssessmentStatus) {
        throw new AppError(
          "ASSESSMENT_CHANGED",
          "The release assessment changed since you opened this decision. Review the updated evidence and confirm again.",
          409,
          { acknowledgementRequired, assessmentStatus: assessment.readiness },
        );
      }

      if (acknowledgementRequired && !request.acknowledgedRisk) {
        throw new AppError(
          "ACKNOWLEDGEMENT_REQUIRED",
          "Shipping with unresolved findings or incomplete evidence requires explicit acknowledgement",
          409,
          { acknowledgementRequired, assessmentStatus: assessment.readiness },
        );
      }

      const result = await store.appendEvent(scope, {
        authorAccountId,
        eventType: "DECISION",
        expectedRevision: request.expectedRevision,
        payload: {
          acknowledgedRisk: acknowledgementRequired,
          assessmentCheckedAt: assessment.checkedAt,
          assessmentStatus: assessment.readiness,
          decision: request.decision,
          reason: request.reason,
        },
        requestFingerprint: fingerprint,
        requestId: request.requestId,
      });
      const authorNames =
        result.status === "CREATED" || result.status === "DUPLICATE"
          ? await names(caller, [result.event])
          : new Map<string, string>();

      return writeResponse(result, (event) => toReleaseEvent(event, authorNames));
    },

    async recordOutcome(caller, request) {
      const authorAccountId = requireAuthor(caller);
      const fingerprint = fingerprintRequest(request);
      const releaseWork = await dependencies.loadJiraReleaseWork({
        apiBaseUrl: caller.apiBaseUrl,
        projectKey: request.projectKey,
        userToken: caller.userToken,
        versionId: request.versionId,
      });
      const release = releaseWork.release;
      const scope = scopeFor(caller, release.projectId, release.id);
      const events = await store.listVersionEvents(scope);
      const duplicate = await duplicateOf(events, request.requestId, fingerprint, caller);

      if (duplicate) {
        return duplicate;
      }

      const state = timelineState(events);

      if (state.hasOutcome) {
        throw timelineComplete();
      }

      if (!release.released) {
        throw new AppError(
          "RELEASE_NOT_RELEASED",
          "Mark the version as released in Jira before recording its outcome",
          409,
        );
      }

      if (state.latestDecision?.payload.decision !== "SHIP") {
        throw new AppError(
          "SHIP_DECISION_REQUIRED",
          "Record a Ship decision before capturing the release outcome",
          409,
        );
      }

      if (state.latestDecision.id !== request.shipDecisionEventId) {
        throw new AppError(
          "SHIP_DECISION_CHANGED",
          "The latest Ship decision changed. Review the timeline and try again.",
          409,
          { currentRevision: state.revision },
        );
      }

      if (state.revision !== request.expectedRevision) {
        throw revisionConflict(state.revision);
      }

      const result = await store.appendEvent(scope, {
        authorAccountId,
        eventType: "OUTCOME",
        expectedRevision: request.expectedRevision,
        payload: {
          areaTags: collectProjectVisibleAreaTags(releaseWork.issues),
          decision: "SHIP",
          lesson: request.lesson,
          observation: request.observation,
          outcome: request.outcome,
          shipDecisionEventId: request.shipDecisionEventId,
          versionName: release.name,
        },
        requestFingerprint: fingerprint,
        requestId: request.requestId,
      });
      const authorNames =
        result.status === "CREATED" || result.status === "DUPLICATE"
          ? await names(caller, [result.event])
          : new Map<string, string>();

      return writeResponse(result, (event) => toReleaseEvent(event, authorNames));
    },
  };
}
