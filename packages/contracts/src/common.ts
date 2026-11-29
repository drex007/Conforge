import { z } from "zod";

const identifierSchema = z.string().trim().min(1).max(255);

export const projectIdSchema = identifierSchema;
export const projectKeySchema = identifierSchema;
export const versionIdSchema = identifierSchema;
export const accountIdSchema = identifierSchema;
export const eventIdSchema = z.uuid();
export const requestIdSchema = z.uuid();
export const revisionSchema = z.number().int().nonnegative();
export const dateTimeSchema = z.iso.datetime({ offset: true });
export const dateSchema = z.iso.date();
export const readinessStatusSchema = z.enum(["BLOCKED", "NEEDS_REVIEW", "READY"]);

export const safeEvidenceUrlSchema = z.url().refine(
  (value) => {
    const url = new URL(value);
    return url.protocol === "https:";
  },
  { message: "Evidence URLs must use HTTPS" },
);

export const areaTagSchema = z
  .string()
  .regex(/^conforge-area-[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(255);

export const areaTagsSchema = z
  .array(areaTagSchema)
  .max(100)
  .refine((tags) => new Set(tags).size === tags.length, {
    message: "Area tags must be unique",
  });

export const eventAuthorSchema = z
  .object({
    accountId: accountIdSchema,
    displayName: z.string().trim().min(1).max(255).optional(),
  })
  .strict();

export type EventAuthor = z.infer<typeof eventAuthorSchema>;
