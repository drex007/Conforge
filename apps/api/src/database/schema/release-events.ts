import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { appInstallations } from "./installations.js";

/**
 * Append-only decision and outcome history for a Jira version. Rows are never updated: a write
 * inserts the next sequential revision for its (installation, project, version) timeline.
 */
export const releaseEvents = pgTable(
  "release_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    installationId: uuid("installation_id")
      .notNull()
      .references(() => appInstallations.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull(),
    versionId: text("version_id").notNull(),
    revision: integer("revision").notNull(),
    requestId: uuid("request_id").notNull(),
    requestFingerprint: text("request_fingerprint").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    authorAccountId: text("author_account_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("release_events_revision_uidx").on(
      table.installationId,
      table.projectId,
      table.versionId,
      table.revision,
    ),
    uniqueIndex("release_events_request_uidx").on(
      table.installationId,
      table.projectId,
      table.versionId,
      table.requestId,
    ),
    uniqueIndex("release_events_single_outcome_uidx")
      .on(table.installationId, table.projectId, table.versionId)
      .where(sql`${table.eventType} = 'OUTCOME'`),
    index("release_events_project_outcomes_idx").on(
      table.installationId,
      table.projectId,
      table.eventType,
      table.createdAt.desc(),
    ),
    check("release_events_event_type_check", sql`${table.eventType} IN ('DECISION', 'OUTCOME')`),
    check("release_events_revision_check", sql`${table.revision} > 0`),
  ],
);

export type ReleaseEventRow = typeof releaseEvents.$inferSelect;
export type NewReleaseEventRow = typeof releaseEvents.$inferInsert;
