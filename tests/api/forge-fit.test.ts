import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JSONWebKeySet,
  type KeyLike,
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";

import { createForgeFitVerifier } from "../../apps/api/src/auth/forge-fit.js";

const APP_ID = "ari:cloud:ecosystem::app/11111111-1111-4111-8111-111111111111";
const OTHER_APP_ID = "ari:cloud:ecosystem::app/22222222-2222-4222-8222-222222222222";
const ENVIRONMENT_ID =
  "ari:cloud:ecosystem::environment/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666";
const INSTALLATION_ID = "ari:cloud:ecosystem::installation/33333333-3333-4333-8333-333333333333";
const CLOUD_ID = "44444444-4444-4444-8444-444444444444";
const API_BASE_URL = `https://api.atlassian.com/ex/jira/${CLOUD_ID}`;
const KEY_ID = "test-key";

let privateKey: KeyLike;
let localJwks: ReturnType<typeof createLocalJWKSet>;

function claims() {
  return {
    app: {
      apiBaseUrl: API_BASE_URL,
      appVersion: "1.0.0",
      environment: { id: ENVIRONMENT_ID, type: "DEVELOPMENT" },
      id: APP_ID,
      installation: {
        contexts: [{ apiBaseUrl: API_BASE_URL, cloudId: CLOUD_ID, name: "jira" }],
        id: INSTALLATION_ID,
      },
      installationId: INSTALLATION_ID,
      module: { key: "conforge-api", type: "core:endpoint" },
    },
    context: {
      cloudId: CLOUD_ID,
      siteUrl: "https://conforge-test.atlassian.net",
    },
    principal: "account-1",
  };
}

async function signFit(
  payload: ReturnType<typeof claims>,
  options: { audience?: string; expired?: boolean; signingKey?: KeyLike } = {},
): Promise<string> {
  const token = new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
    .setAudience(options.audience ?? APP_ID)
    .setIssuer("forge/invocation-token")
    .setIssuedAt()
    .setNotBefore(0);

  if (options.expired) {
    token.setExpirationTime(1);
  } else {
    token.setExpirationTime("1m");
  }

  return token.sign(options.signingKey ?? privateKey);
}

beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  const publicJwk = await exportJWK(keys.publicKey);
  const jwks: JSONWebKeySet = {
    keys: [{ ...publicJwk, alg: "RS256", kid: KEY_ID, use: "sig" }],
  };
  localJwks = createLocalJWKSet(jwks);
});

describe("Forge Invocation Token verification", () => {
  it("returns a trusted tenant context for a valid Jira FIT", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });

    await expect(verify(await signFit(claims()))).resolves.toEqual({
      accountId: "account-1",
      apiBaseUrl: API_BASE_URL,
      appId: APP_ID,
      cloudId: CLOUD_ID,
      environmentId: ENVIRONMENT_ID,
      environmentType: "DEVELOPMENT",
      installationId: INSTALLATION_ID,
      moduleKey: "conforge-api",
      siteUrl: "https://conforge-test.atlassian.net",
    });
  });

  it("accepts a Custom UI call signed with the project page module", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const payload = claims();
    // Shape observed on a live Jira site: invokeRemote names the calling page, not the endpoint.
    payload.app.module = { key: "conforge-project-page", type: "jira:projectPage" };

    await expect(verify(await signFit(payload))).resolves.toMatchObject({
      cloudId: CLOUD_ID,
      moduleKey: "conforge-project-page",
    });
  });

  it.each(["conforge-rovo-api", "get-release-assessment"])(
    "accepts the Rovo action module key %s and derives the cloud from the installation",
    async (moduleKey) => {
      const verify = createForgeFitVerifier({
        appId: APP_ID,
        environmentId: ENVIRONMENT_ID,
        verificationKey: localJwks,
      });
      const payload = claims() as ReturnType<typeof claims> & { context?: unknown };
      payload.app.module = { key: moduleKey, type: "core:endpoint" };
      delete payload.context;

      await expect(verify(await signFit(payload))).resolves.toMatchObject({
        cloudId: CLOUD_ID,
        moduleKey,
      });
    },
  );

  it("rejects other module keys", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const payload = claims();
    payload.app.module = { key: "another-endpoint", type: "core:endpoint" };

    await expect(verify(await signFit(payload))).rejects.toThrow(
      "Forge invocation is for a different endpoint",
    );
  });

  it("requires the cloud ID when the installation spans several Jira sites", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const payload = claims() as ReturnType<typeof claims> & { context?: unknown };
    payload.app.installation.contexts.push({
      apiBaseUrl: "https://api.atlassian.com/ex/jira/other",
      cloudId: "other-cloud",
      name: "jira",
    });
    delete payload.context;

    await expect(verify(await signFit(payload))).rejects.toThrow(
      "Forge invocation is missing the Jira cloud ID",
    );
  });

  it("rejects a token issued for another audience", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });

    await expect(verify(await signFit(claims(), { audience: OTHER_APP_ID }))).rejects.toThrow();
  });

  it("rejects an expired token", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });

    await expect(verify(await signFit(claims(), { expired: true }))).rejects.toThrow();
  });

  it("rejects a token with a forged signature", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const attackerKeys = await generateKeyPair("RS256");

    await expect(
      verify(await signFit(claims(), { signingKey: attackerKeys.privateKey })),
    ).rejects.toThrow();
  });

  it("rejects a mismatched trusted app claim", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const payload = claims();
    payload.app.id = OTHER_APP_ID;

    await expect(verify(await signFit(payload))).rejects.toThrow(
      "Forge app claim does not match the configured app",
    );
  });

  it("rejects a token from another Forge environment", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: `${ENVIRONMENT_ID}-other`,
      verificationKey: localJwks,
    });

    await expect(verify(await signFit(claims()))).rejects.toThrow(
      "Forge invocation is for a different environment",
    );
  });

  it("rejects a cloud outside the signed Jira installation contexts", async () => {
    const verify = createForgeFitVerifier({
      appId: APP_ID,
      environmentId: ENVIRONMENT_ID,
      verificationKey: localJwks,
    });
    const payload = claims();
    payload.context.cloudId = "55555555-5555-4555-8555-555555555555";

    await expect(verify(await signFit(payload))).rejects.toThrow(
      "Forge invocation is not for an installed Jira context",
    );
  });
});
