-- Family linking (Dec 2026): a mobile number shared by a family; relation to the main member (FRL codes).
CREATE TABLE IF NOT EXISTS "family" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "head_patient_id" uuid NOT NULL REFERENCES "patient"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "family_id" uuid REFERENCES "family"("id");
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "family_relation" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_family_idx" ON "patient" ("family_id");
