import { invokeRemote, view } from "@forge/bridge";

import { parseForgeContext, type ConforgeForgeContext } from "./context.js";

export interface ForgeShellData {
  apiStatus: "connected";
  context: ConforgeForgeContext;
}

interface SessionResponseBody {
  cloudId?: unknown;
  environmentType?: unknown;
  status?: unknown;
}

function isSessionResponseBody(value: unknown): value is SessionResponseBody {
  return typeof value === "object" && value !== null;
}

export async function loadForgeShell(): Promise<ForgeShellData> {
  await view.theme.enable();

  const [rawContext, sessionResponse] = await Promise.all([
    view.getContext(),
    invokeRemote({ method: "GET", path: "/api/session" }),
  ]);

  if (
    sessionResponse.status !== 200 ||
    !isSessionResponseBody(sessionResponse.body) ||
    sessionResponse.body.status !== "authenticated"
  ) {
    throw new Error("The Conforge API session could not be established");
  }

  const context = parseForgeContext(rawContext);

  if (sessionResponse.body.cloudId !== context.cloudId) {
    throw new Error("The Forge frontend and API tenant contexts do not match");
  }

  return {
    apiStatus: "connected",
    context,
  };
}
