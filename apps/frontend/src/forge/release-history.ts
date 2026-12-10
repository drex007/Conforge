import {
  apiErrorResponseSchema,
  outcomePreviewSchema,
  releaseTimelineSchema,
  writeEventResponseSchema,
  type OutcomePreview,
  type RecordDecisionRequest,
  type RecordOutcomeRequest,
  type ReleaseTimeline,
  type WriteEventResponse,
} from "@conforge/contracts";
import { invokeRemote } from "@forge/bridge";

export type { OutcomePreview, ReleaseTimeline, WriteEventResponse };

/** An API failure with the server's stable error code and any structured details. */
export class ConforgeApiError extends Error {
  public constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly details: Record<string, string | number | boolean> = {},
  ) {
    super(message);
    this.name = "ConforgeApiError";
  }

  public get retryable(): boolean {
    return this.status === 502 || this.status === 503 || this.status === 504;
  }
}

function fallbackMessage(status: number, action: string): string {
  switch (status) {
    case 401:
      return "Jira user authorization is required. Refresh the page and try again.";
    case 403:
      return `You do not have permission to ${action}.`;
    case 404:
      return "This Jira release could not be found in the selected project.";
    case 503:
    case 504:
      return "Jira is temporarily unavailable. Please try again.";
    default:
      return `Conforge could not ${action}.`;
  }
}

function apiError(status: number, body: unknown, action: string): ConforgeApiError {
  const parsed = apiErrorResponseSchema.safeParse(body);

  if (parsed.success) {
    // Server messages for 4xx responses are written for end users; 5xx messages stay generic.
    const message = status < 500 ? parsed.data.error.message : fallbackMessage(status, action);
    return new ConforgeApiError(
      message,
      status,
      parsed.data.error.code,
      parsed.data.error.details ?? {},
    );
  }

  return new ConforgeApiError(fallbackMessage(status, action), status, "UNKNOWN_ERROR");
}

function releasePath(projectKey: string, versionId: string, suffix: string): string {
  return `/api/projects/${encodeURIComponent(projectKey)}/versions/${encodeURIComponent(versionId)}/${suffix}`;
}

export async function loadReleaseTimeline(
  projectKey: string,
  versionId: string,
): Promise<ReleaseTimeline> {
  const response = await invokeRemote({
    method: "GET",
    path: releasePath(projectKey, versionId, "timeline"),
  });

  if (response.status !== 200) {
    throw apiError(response.status, response.body, "load the release timeline");
  }

  const timeline = releaseTimelineSchema.safeParse(response.body);

  if (!timeline.success || timeline.data.versionId !== versionId) {
    throw new Error("The Conforge API returned an invalid release timeline");
  }

  return timeline.data;
}

export async function loadOutcomePreview(
  projectKey: string,
  versionId: string,
): Promise<OutcomePreview> {
  const response = await invokeRemote({
    method: "GET",
    path: releasePath(projectKey, versionId, "outcome-preview"),
  });

  if (response.status !== 200) {
    throw apiError(response.status, response.body, "preview the outcome area tags");
  }

  const preview = outcomePreviewSchema.safeParse(response.body);

  if (!preview.success) {
    throw new Error("The Conforge API returned an invalid outcome preview");
  }

  return preview.data;
}

async function writeEvent(
  path: string,
  body: RecordDecisionRequest | RecordOutcomeRequest,
  action: string,
): Promise<WriteEventResponse> {
  const response = await invokeRemote({
    body,
    headers: { "content-type": "application/json" },
    method: "POST",
    path,
  });

  if (response.status !== 201) {
    throw apiError(response.status, response.body, action);
  }

  const written = writeEventResponseSchema.safeParse(response.body);

  if (!written.success || written.data.event.requestId !== body.requestId) {
    throw new Error("The Conforge API returned an invalid release record");
  }

  return written.data;
}

export async function recordDecision(request: RecordDecisionRequest): Promise<WriteEventResponse> {
  return writeEvent(
    releasePath(request.projectKey, request.versionId, "decisions"),
    request,
    "record this decision",
  );
}

export async function recordOutcome(request: RecordOutcomeRequest): Promise<WriteEventResponse> {
  return writeEvent(
    releasePath(request.projectKey, request.versionId, "outcomes"),
    request,
    "record this outcome",
  );
}
