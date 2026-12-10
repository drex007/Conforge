import { z } from "zod";

import type { JiraFetch } from "./versions.js";

const MAX_ACCOUNTS = 50;
const REQUEST_TIMEOUT_MS = 5_000;

const bulkUsersSchema = z
  .object({
    values: z.array(
      z
        .object({
          accountId: z.string().trim().min(1),
          displayName: z.string().trim().min(1).max(255).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export interface ResolveUserNamesInput {
  accountIds: string[];
  apiBaseUrl: string;
  userToken: string;
}

export type ResolveUserNames = (input: ResolveUserNamesInput) => Promise<Map<string, string>>;

/**
 * Best-effort display names for timeline authors, read with the caller's token so Jira applies
 * its own profile visibility. Any failure returns no names; the timeline still renders.
 */
export function createJiraUserNameResolver(
  options: { fetch?: JiraFetch; requestTimeoutMs?: number } = {},
): ResolveUserNames {
  const fetchJira = options.fetch ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  return async (input) => {
    const accountIds = [...new Set(input.accountIds)].slice(0, MAX_ACCOUNTS);
    const names = new Map<string, string>();

    if (accountIds.length === 0) {
      return names;
    }

    const baseUrl = input.apiBaseUrl.endsWith("/")
      ? input.apiBaseUrl.slice(0, -1)
      : input.apiBaseUrl;
    const url = new URL(`${baseUrl}/rest/api/3/user/bulk`);
    url.searchParams.set("maxResults", String(MAX_ACCOUNTS));

    for (const accountId of accountIds) {
      url.searchParams.append("accountId", accountId);
    }

    try {
      const response = await fetchJira(url, {
        headers: { accept: "application/json", authorization: `Bearer ${input.userToken}` },
        method: "GET",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });

      if (!response.ok) {
        return names;
      }

      const parsed = bulkUsersSchema.safeParse(await response.json());

      if (parsed.success) {
        for (const user of parsed.data.values) {
          if (user.displayName && accountIds.includes(user.accountId)) {
            names.set(user.accountId, user.displayName);
          }
        }
      }
    } catch {
      return names;
    }

    return names;
  };
}
