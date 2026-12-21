/**
 * Teamwork Graph GraphQL gateway for OAuth bearer tokens. The Forge user token is an OAuth token,
 * so requests go through api.atlassian.com rather than the site gateway.
 */
export const TEAMWORK_GRAPH_URL = "https://api.atlassian.com/graphql/twg";

export type TeamworkGraphFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Why one Teamwork Graph page could not be fully verified. Never contains tokens. */
export interface TeamworkGraphIncompleteEvidence {
  detail?: string;
  issueId: string;
  operation: string;
  reason:
    | "GRAPHQL_ERRORS"
    | "HTTP_ERROR"
    | "INVALID_CONNECTION"
    | "INVALID_NODE"
    | "INVALID_RESPONSE"
    | "REQUEST_FAILED";
  status?: number;
}

export type ReportTeamworkGraphIncomplete = (evidence: TeamworkGraphIncompleteEvidence) => void;

const MAX_DETAIL_LENGTH = 500;

/** Shortens GraphQL errors or response text so logs show the cause without whole payloads. */
export function describeGraphDetail(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}…` : text;
}

export function positiveInteger(value: number, optionName: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${optionName} must be a positive integer`);
  }

  return value;
}

export function httpsEndpoint(value: string): URL {
  const endpoint = new URL(value);

  if (endpoint.protocol !== "https:") {
    throw new TypeError("Teamwork Graph endpoint must use HTTPS");
  }

  return endpoint;
}

export function issueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      const value = values[index];

      if (value !== undefined) {
        results[index] = await mapper(value);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => worker()),
  );
  return results;
}
