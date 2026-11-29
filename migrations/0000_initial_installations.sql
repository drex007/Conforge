CREATE TABLE "app_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"forge_installation_id" text NOT NULL,
	"cloud_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "app_installations_forge_installation_id_uidx" ON "app_installations" USING btree ("forge_installation_id");--> statement-breakpoint
CREATE INDEX "app_installations_cloud_id_idx" ON "app_installations" USING btree ("cloud_id");