-- Patient timeline (Dec 2026): start and end at each area (ARE codes) to work out waiting and chair time.
CREATE TABLE IF NOT EXISTS "visit_area" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL REFERENCES "visit"("id"),
  "area" text NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_by" uuid,
  "ended_at" timestamp with time zone,
  "ended_by" uuid
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_area_visit_idx" ON "visit_area" ("visit_id","started_at");
