import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { RunRovoAssessmentAction } from "../rovo/release-assessment-action.js";
import type { RunRovoHistoryAction } from "../rovo/release-history-action.js";
import { requireUserContext } from "./guards.js";

const inputValue = z
  .union([z.string(), z.number()])
  .transform(String)
  .pipe(z.string().trim().max(255))
  .optional();

const actionInputSchema = z
  .object({
    projectKey: inputValue,
    versionId: inputValue,
  })
  .passthrough();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Rovo does not document the body an endpoint-backed action receives, so inputs are read from
 * the top level, `payload`, or `inputs`. The Jira project from the invocation context is only a
 * fallback; the caller's permissions are always checked for the resolved project.
 */
export function readRovoActionInput(body: unknown): { projectKey?: string; versionId?: string } {
  const candidates = isRecord(body) ? [body, body.payload, body.inputs].filter(isRecord) : [];
  let projectKey: string | undefined;
  let versionId: string | undefined;

  for (const candidate of candidates) {
    const parsed = actionInputSchema.safeParse(candidate);

    if (parsed.success) {
      projectKey ||= parsed.data.projectKey || undefined;
      versionId ||= parsed.data.versionId || undefined;
    }
  }

  if (!projectKey && isRecord(body)) {
    const context = isRecord(body.context) ? body.context : undefined;
    const jira = context && isRecord(context.jira) ? context.jira : undefined;

    if (jira && typeof jira.projectKey === "string") {
      projectKey = jira.projectKey;
    }
  }

  return {
    ...(projectKey ? { projectKey } : {}),
    ...(versionId ? { versionId } : {}),
  };
}

export interface RovoActions {
  assessment: RunRovoAssessmentAction;
  history: RunRovoHistoryAction;
}

/** Routes for the Rovo actions, which the `rovo:mcp` module also exposes as MCP tools. */
export function registerRovoRoutes(server: FastifyInstance, actions: RovoActions): void {
  const routes = [
    ["/rovo/release-assessment", actions.assessment],
    ["/rovo/release-history", actions.history],
  ] as const;

  for (const [path, action] of routes) {
    server.post(path, async (request) => {
      const context = requireUserContext(request);
      return action(context, readRovoActionInput(request.body));
    });

    // The request method for endpoint-backed actions is undocumented; accept query inputs too.
    server.get<{ Querystring: Record<string, unknown> }>(path, async (request) => {
      const context = requireUserContext(request);
      return action(context, readRovoActionInput(request.query));
    });
  }
}
