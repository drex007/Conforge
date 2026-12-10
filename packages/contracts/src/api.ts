import { z } from "zod";

export const apiResponseMetaSchema = z
  .object({
    requestId: z.string().trim().min(1).max(255),
  })
  .strict();

export const apiErrorResponseSchema = z
  .object({
    error: z
      .object({
        code: z
          .string()
          .regex(/^[A-Z][A-Z0-9_]*$/)
          .max(100),
        details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        fieldErrors: z.record(z.string(), z.array(z.string().min(1))).optional(),
        message: z.string().trim().min(1).max(1_000),
      })
      .strict(),
    meta: apiResponseMetaSchema.optional(),
  })
  .strict();

export function createApiSuccessSchema<TSchema extends z.ZodType>(dataSchema: TSchema) {
  return z
    .object({
      data: dataSchema,
      meta: apiResponseMetaSchema,
    })
    .strict();
}

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
export type ApiResponseMeta = z.infer<typeof apiResponseMetaSchema>;
