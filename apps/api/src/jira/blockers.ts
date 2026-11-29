import { z } from "zod";

import type { JiraReleaseWorkSnapshot } from "./release-work.js";
import type { JiraFetch } from "./versions.js";

const DEFAULT_CONCURRENCY = 5;
const DEFAULT_MAX_TARGETS = 100;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const BLOCKS_LINK_TYPE = "blocks";

const jiraIdSchema = z
  .union([z.string().trim().regex(/^\d+$/), z.number().int().nonnegative()])
  .transform(String);
const nonEmptyString = z.string().trim().min(1);

const jiraBlockerSchema = z
  .object({
    fields: z
      .object({
        assignee: z
          .object({
            accountId: nonEmptyString.optional(),
            displayName: nonEmptyString,
          })
          .passthrough()
          .nullable(),
        security: z.object({ id: jiraIdSchema }).passthrough().nullable().optional(),
        status: z
          .object({
            statusCategory: z
              .object({
                key: nonEmptyString,
                name: nonEmptyString,
              })
              .passthrough(),
          })
          .passthrough(),
      })
      .passthrough(),
    id: jiraIdSchema,
    key: nonEmptyString,
  })
  .passthrough();

export interface JiraIncomingBlocker {
  assignee: { accountId?: string; displayName: string } | null;
  hasIssueSecurity: boolean;
  id: string;
  key: string;
  statusCategoryKey: string;
  statusCategoryName: string;
}

export interface JiraIncomingBlockerSnapshot {
  blockers: JiraIncomingBlocker[];
  uniqueTargetCount: number;
  unverifiedTargetCount: number;
}

export interface ResolveJiraIncomingBlockersInput {
  apiBaseUrl: string;
  releaseWork: JiraReleaseWorkSnapshot;
  userToken: string;
}

export type ResolveJiraIncomingBlockers = (
  input: ResolveJiraIncomingBlockersInput,
) => Promise<JiraIncomingBlockerSnapshot>;

export interface JiraIncomingBlockerClientOptions {
  concurrency?: number;
  fetch?: JiraFetch;
  maxTargets?: number;
  requestTimeoutMs?: number;
}

function positiveInteger(value: number, optionName: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${optionName} must be a positive integer`);
  }

  return value;
}

function issueUrl(apiBaseUrl: string, issueId: string): URL {
  const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  const url = new URL(`${baseUrl}/rest/api/3/issue/${encodeURIComponent(issueId)}`);

  url.searchParams.set("fields", "assignee,security,status");
  return url;
}

function incomingTargetIds(releaseWork: JiraReleaseWorkSnapshot): string[] {
  const targetIds = new Set<string>();

  for (const issue of releaseWork.issues) {
    for (const link of issue.links) {
      if (link.direction === "INWARD" && link.typeName.toLowerCase() === BLOCKS_LINK_TYPE) {
        targetIds.add(link.targetIssueId);
      }
    }
  }

  return [...targetIds];
}

function normalizeBlocker(value: unknown, requestedId: string): JiraIncomingBlocker | null {
  const blocker = jiraBlockerSchema.safeParse(value);

  if (!blocker.success || blocker.data.id !== requestedId) {
    return null;
  }

  return {
    assignee: blocker.data.fields.assignee
      ? {
          ...(blocker.data.fields.assignee.accountId
            ? { accountId: blocker.data.fields.assignee.accountId }
            : {}),
          displayName: blocker.data.fields.assignee.displayName,
        }
      : null,
    hasIssueSecurity: blocker.data.fields.security != null,
    id: blocker.data.id,
    key: blocker.data.key,
    statusCategoryKey: blocker.data.fields.status.statusCategory.key,
    statusCategoryName: blocker.data.fields.status.statusCategory.name,
  };
}

async function resolveTarget(
  fetchJira: JiraFetch,
  input: ResolveJiraIncomingBlockersInput,
  targetId: string,
  requestTimeoutMs: number,
): Promise<JiraIncomingBlocker | null> {
  const signal = AbortSignal.timeout(requestTimeoutMs);

  try {
    const response = await fetchJira(issueUrl(input.apiBaseUrl, targetId), {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${input.userToken}`,
      },
      method: "GET",
      signal,
    });

    if (!response.ok) {
      return null;
    }

    return normalizeBlocker(await response.json(), targetId);
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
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

export function createJiraIncomingBlockerClient(
  options: JiraIncomingBlockerClientOptions = {},
): ResolveJiraIncomingBlockers {
  const fetchJira = options.fetch ?? fetch;
  const concurrency = positiveInteger(options.concurrency ?? DEFAULT_CONCURRENCY, "concurrency");
  const maxTargets = positiveInteger(options.maxTargets ?? DEFAULT_MAX_TARGETS, "maxTargets");
  const requestTimeoutMs = positiveInteger(
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    "requestTimeoutMs",
  );

  return async (input) => {
    const targetIds = incomingTargetIds(input.releaseWork);
    const attemptedTargetIds = targetIds.slice(0, maxTargets);
    const results = await mapWithConcurrency(attemptedTargetIds, concurrency, async (targetId) =>
      resolveTarget(fetchJira, input, targetId, requestTimeoutMs),
    );
    const blockers = results.filter(
      (result): result is JiraIncomingBlocker => result !== null && result !== undefined,
    );

    return {
      blockers,
      uniqueTargetCount: targetIds.length,
      unverifiedTargetCount: targetIds.length - blockers.length,
    };
  };
}
