import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { RunRovoAssessmentAction } from "../rovo/release-assessment-action.js";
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

export function registerRovoRoutes(
  server: FastifyInstance,
  runAssessmentAction: RunRovoAssessmentAction,
): void {
  server.post("/rovo/release-assessment", async (request) => {
    const context = requireUserContext(request);
    return runAssessmentAction(context, readRovoActionInput(request.body));
  });

  server.get<{ Querystring: Record<string, unknown> }>(
    "/rovo/release-assessment",
    async (request) => {
      const context = requireUserContext(request);
      return runAssessmentAction(context, readRovoActionInput(request.query));
    },
  );
}
