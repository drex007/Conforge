import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  apiErrorResponseSchema,
  createApiSuccessSchema,
} from "../../packages/contracts/src/index.js";

describe("API envelopes", () => {
  it("validates success data with request metadata", () => {
    const schema = createApiSuccessSchema(z.object({ status: z.literal("ok") }).strict());
    const result = schema.parse({
      data: { status: "ok" },
      meta: { requestId: "request-123" },
    });

    expect(result.data.status).toBe("ok");
  });

  it("rejects unsafe error codes and unknown fields", () => {
    const result = apiErrorResponseSchema.safeParse({
      debugStack: "must never leave the API",
      error: {
        code: "internal-error",
        message: "Unexpected server error",
      },
    });

    expect(result.success).toBe(false);
  });
});
