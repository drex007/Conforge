import { invokeRemote, view } from "@forge/bridge";

import { parseForgeContext, type ConforgeForgeContext } from "./context.js";

export interface ForgeShellData {
  apiStatus: "connected";
  context: ConforgeForgeContext;
}

interface HealthResponseBody {
  service?: unknown;
  status?: unknown;
}

function isHealthResponseBody(value: unknown): value is HealthResponseBody {
  return typeof value === "object" && value !== null;
}

export async function loadForgeShell(): Promise<ForgeShellData> {
  await view.theme.enable();

  const [rawContext, healthResponse] = await Promise.all([
    view.getContext(),
    invokeRemote({ method: "GET", path: "/health" }),
  ]);

  if (
    healthResponse.status !== 200 ||
    !isHealthResponseBody(healthResponse.body) ||
    healthResponse.body.service !== "conforge-api" ||
    healthResponse.body.status !== "ok"
  ) {
    throw new Error("The Conforge API health check failed");
  }

  return {
    apiStatus: "connected",
    context: parseForgeContext(rawContext),
  };
}
