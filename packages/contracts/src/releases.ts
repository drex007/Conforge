import { z } from "zod";

import { dateSchema, projectIdSchema, projectKeySchema, versionIdSchema } from "./common.js";

export const releaseVersionSchema = z
  .object({
    archived: z.boolean(),
    id: versionIdSchema,
    name: z.string().trim().min(1).max(255),
    projectId: projectIdSchema,
    projectKey: projectKeySchema,
    releaseDate: dateSchema.nullable(),
    released: z.boolean(),
  })
  .strict();

export const releaseReferenceSchema = releaseVersionSchema.pick({
  id: true,
  name: true,
  projectId: true,
  projectKey: true,
});

export const listProjectVersionsRequestSchema = z
  .object({
    projectKey: projectKeySchema,
  })
  .strict();

export const listProjectVersionsResponseSchema = z
  .object({
    versions: z.array(releaseVersionSchema),
  })
  .strict();

export type ReleaseVersion = z.infer<typeof releaseVersionSchema>;
export type ReleaseReference = z.infer<typeof releaseReferenceSchema>;
export type ListProjectVersionsRequest = z.infer<typeof listProjectVersionsRequestSchema>;
export type ListProjectVersionsResponse = z.infer<typeof listProjectVersionsResponseSchema>;
