import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type JWTVerifyOptions } from "jose";
import { z } from "zod";

const FORGE_INVOCATION_ISSUER = "forge/invocation-token";
const FORGE_JWKS_URL = "https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json";
const FORGE_ENDPOINT_KEY = "conforge-api";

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

    if (claims.app.module.key !== FORGE_ENDPOINT_KEY) {
      throw new Error("Forge invocation is for a different endpoint");
    }

    if (claims.app.environment.id !== options.environmentId) {
      throw new Error("Forge invocation is for a different environment");
    }

    const cloudId = claims.context?.cloudId;

    if (!cloudId) {
      throw new Error("Forge invocation is missing the Jira cloud ID");
    }

    const jiraContext = claims.app.installation.contexts.find(
      (context) => context.name === "jira" && context.cloudId === cloudId,
    );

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
      },
      {
        accountId: claims.principal,
        siteUrl: claims.context?.siteUrl,
      },
    );
  };
}
