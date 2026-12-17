-- Front desk (PR B, Dec 2026): high-risk note, staff notes on a patient, mobile number history,
-- per-user favourites, and Report a problem.
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "risk_note" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "favourites" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_note" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL REFERENCES "patient"("id"),
  "note" text NOT NULL,
  "by_id" uuid NOT NULL,
  "by_name" text NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "done_at" timestamp with time zone,
  "done_by" uuid
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_note_patient_idx" ON "patient_note" ("patient_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_mobile_change" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "patient_id" uuid NOT NULL REFERENCES "patient"("id"),
  "field" text NOT NULL,
  "old_value" text,
  "new_value" text,
  "by_id" uuid NOT NULL,
  "by_name" text NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_mobile_change_patient_idx" ON "patient_mobile_change" ("patient_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_mobile_change_old_idx" ON "patient_mobile_change" ("old_value");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "problem_report" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "by_id" uuid NOT NULL,
  "by_name" text NOT NULL,
  "pc_name" text,
  "screen" text,
  "path" text NOT NULL,
  "patient_id" uuid,
  "visit_id" uuid,
  "note" text NOT NULL,
  "picture" text,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone,
  "closed_by" uuid,
  "reply" text
);
