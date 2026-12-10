CREATE TABLE "release_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"installation_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"version_id" text NOT NULL,
	"revision" integer NOT NULL,
	"request_id" uuid NOT NULL,
	"request_fingerprint" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"author_account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_events_event_type_check" CHECK ("release_events"."event_type" IN ('DECISION', 'OUTCOME')),
	CONSTRAINT "release_events_revision_check" CHECK ("release_events"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "release_events" ADD CONSTRAINT "release_events_installation_id_app_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."app_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "release_events_revision_uidx" ON "release_events" USING btree ("installation_id","project_id","version_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "release_events_request_uidx" ON "release_events" USING btree ("installation_id","project_id","version_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "release_events_single_outcome_uidx" ON "release_events" USING btree ("installation_id","project_id","version_id") WHERE "release_events"."event_type" = 'OUTCOME';--> statement-breakpoint
CREATE INDEX "release_events_project_outcomes_idx" ON "release_events" USING btree ("installation_id","project_id","event_type","created_at" DESC NULLS LAST);