import { z } from "zod";

import { AppError } from "../errors/app-error.js";
import type { JiraFetch } from "./versions.js";

const REQUEST_TIMEOUT_MS = 5_000;

const serverInfoSchema = z
  .object({
    baseUrl: z.url().refine((value) => value.startsWith("https://")),
  })
  .passthrough();

export type ResolveSiteUrl = (input: { apiBaseUrl: string; userToken: string }) => Promise<string>;

/**
 * Reads the Jira site URL used for evidence links when the invocation token does not carry it,
 * which can happen for non-UI invocations such as Rovo actions.
 */
export function createJiraSiteUrlResolver(
  options: { fetch?: JiraFetch; requestTimeoutMs?: number } = {},
): ResolveSiteUrl {
  const fetchJira = options.fetch ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

  return async ({ apiBaseUrl, userToken }) => {
    const baseUrl = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
    let body: unknown;

    try {
      const response = await fetchJira(new URL(`${baseUrl}/rest/api/3/serverInfo`), {
        headers: { accept: "application/json", authorization: `Bearer ${userToken}` },
        method: "GET",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });

      if (!response.ok) {
        throw new Error(`Jira server info returned ${response.status}`);
      }

      body = await response.json();
    } catch {
      throw new AppError("JIRA_SITE_UNAVAILABLE", "Jira site details are unavailable", 502);
    }

    const parsed = serverInfoSchema.safeParse(body);

    if (!parsed.success) {
      throw new AppError("INVALID_JIRA_RESPONSE", "Jira returned invalid site details", 502);
    }

    return new URL(parsed.data.baseUrl).origin;
  };
}
