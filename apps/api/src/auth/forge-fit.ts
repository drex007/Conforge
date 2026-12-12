import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type JWTVerifyOptions } from "jose";
import { z } from "zod";

const FORGE_INVOCATION_ISSUER = "forge/invocation-token";
const FORGE_JWKS_URL = "https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json";
/** Module keys allowed to call the remote: the UI page and endpoint, the Rovo agent and actions. */
export const FORGE_UI_ENDPOINT_KEY = "conforge-api";
/** Custom UI calls through invokeRemote are signed with the calling page module, not the endpoint. */
export const FORGE_PROJECT_PAGE_KEY = "conforge-project-page";
export const FORGE_ROVO_AGENT_KEY = "conforge-release-advisor";
export const FORGE_MCP_KEY = "conforge-mcp";
export const FORGE_ROVO_ENDPOINT_KEY = "conforge-rovo-api";
export const FORGE_ROVO_ACTION_KEY = "get-release-assessment";
export const FORGE_ROVO_HISTORY_ENDPOINT_KEY = "conforge-rovo-history-api";
export const FORGE_ROVO_HISTORY_ACTION_KEY = "get-release-history";
export const FORGE_MODULE_KEYS: ReadonlySet<string> = new Set([
  FORGE_PROJECT_PAGE_KEY,
  FORGE_UI_ENDPOINT_KEY,
  FORGE_ROVO_ENDPOINT_KEY,
  FORGE_ROVO_HISTORY_ENDPOINT_KEY,
  // The Rovo docs do not say whether an endpoint-backed action (also used as an MCP tool) is
  // signed with the endpoint key or the action key, so both are accepted.
  FORGE_ROVO_ACTION_KEY,
  FORGE_ROVO_HISTORY_ACTION_KEY,
  // Not yet observed on a live site: Rovo may sign action calls with the agent or MCP module.
  FORGE_ROVO_AGENT_KEY,
  FORGE_MCP_KEY,
]);

const nonEmptyString = z.string().trim().min(1);
const forgeInstallationId = z
  .string()
  .regex(
    /^ari:cloud:ecosystem::installation\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  );
const httpsUrl = z.url().refine((value) => value.startsWith("https://"), {
  message: "Expected an HTTPS URL",
});

const forgeFitSchema = z.object({
  app: z.object({
    apiBaseUrl: httpsUrl,
    environment: z.object({
      id: nonEmptyString,
      type: z.enum(["DEVELOPMENT", "STAGING", "PRODUCTION"]),
    }),
    id: nonEmptyString,
    installation: z.object({
      contexts: z.array(
        z.object({
          apiBaseUrl: httpsUrl,
          cloudId: nonEmptyString.optional(),
          name: nonEmptyString,
          workspaceId: nonEmptyString.optional(),
        }),
      ),
      id: forgeInstallationId,
    }),
    installationId: forgeInstallationId,
    module: z.object({
      key: nonEmptyString,
      type: nonEmptyString,
    }),
  }),
  context: z
    .object({
      cloudId: nonEmptyString.optional(),
      siteUrl: httpsUrl.optional(),
    })
    .optional(),
  icLabel: nonEmptyString.optional(),
  principal: nonEmptyString.optional(),
});

export interface ForgeInvocationContext {
  accountId?: string;
  apiBaseUrl: string;
  appId: string;
  cloudId: string;
  environmentId: string;
  environmentType: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  installationId: string;
  moduleKey: string;
  siteUrl?: string;
}

export type VerifyForgeInvocation = (token: string) => Promise<ForgeInvocationContext>;

export interface ForgeFitVerifierOptions {
  appId: string;
  environmentId: string;
  verificationKey?: JWTVerifyGetKey;
}

function contextWithOptionalFields(
  base: Omit<ForgeInvocationContext, "accountId" | "siteUrl">,
  optional: { accountId?: string | undefined; siteUrl?: string | undefined },
): ForgeInvocationContext {
  return {
    ...base,
    ...(optional.accountId ? { accountId: optional.accountId } : {}),
    ...(optional.siteUrl ? { siteUrl: optional.siteUrl } : {}),
  };
}

export function createForgeFitVerifier(options: ForgeFitVerifierOptions): VerifyForgeInvocation {
  const verificationKey = options.verificationKey ?? createRemoteJWKSet(new URL(FORGE_JWKS_URL));
  const verifyOptions: JWTVerifyOptions = {
    algorithms: ["RS256"],
    audience: options.appId,
    clockTolerance: 5,
    issuer: FORGE_INVOCATION_ISSUER,
  };

  return async (token) => {
    const { payload } = await jwtVerify(token, verificationKey, verifyOptions);
    const claims = forgeFitSchema.parse(payload);

    if (claims.icLabel) {
      throw new Error("Isolated Cloud FITs require a configured JWKS URL template");
    }

    if (claims.app.id !== options.appId) {
      throw new Error("Forge app claim does not match the configured app");
    }

    if (claims.app.installationId !== claims.app.installation.id) {
      throw new Error("Forge installation claims do not match");
    }

    if (!FORGE_MODULE_KEYS.has(claims.app.module.key)) {
      throw new Error("Forge invocation is for a different endpoint");
    }

    if (claims.app.environment.id !== options.environmentId) {
      throw new Error("Forge invocation is for a different environment");
    }

    const jiraContexts = claims.app.installation.contexts.filter(
      (context) => context.name === "jira" && context.cloudId,
    );
    // UI invocations carry the cloud ID in `context`. Other invocation types may omit it; then the
    // signed installation must identify exactly one Jira site.
    const cloudId =
      claims.context?.cloudId ?? (jiraContexts.length === 1 ? jiraContexts[0]?.cloudId : undefined);

    if (!cloudId) {
      throw new Error("Forge invocation is missing the Jira cloud ID");
    }

    const jiraContext = jiraContexts.find((context) => context.cloudId === cloudId);

    if (!jiraContext?.cloudId) {
      throw new Error("Forge invocation is not for an installed Jira context");
    }

    if (claims.app.apiBaseUrl !== jiraContext.apiBaseUrl) {
      throw new Error("Forge API base URL does not match the Jira installation context");
    }

    return contextWithOptionalFields(
      {
        apiBaseUrl: claims.app.apiBaseUrl,
        appId: claims.app.id,
        cloudId: jiraContext.cloudId,
        environmentId: claims.app.environment.id,
        environmentType: claims.app.environment.type,
        installationId: claims.app.installation.id,
        moduleKey: claims.app.module.key,
      },
      {
        accountId: claims.principal,
        siteUrl: claims.context?.siteUrl,
      },
    );
  };
}
