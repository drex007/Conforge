import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const appInstallations = pgTable(
  "app_installations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    forgeInstallationId: text("forge_installation_id").notNull(),
    cloudId: text("cloud_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("app_installations_forge_installation_id_uidx").on(table.forgeInstallationId),
    index("app_installations_cloud_id_idx").on(table.cloudId),
  ],
);

export type AppInstallation = typeof appInstallations.$inferSelect;
export type NewAppInstallation = typeof appInstallations.$inferInsert;
