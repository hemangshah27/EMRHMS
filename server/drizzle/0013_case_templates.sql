-- Case paper templates (Dec 2026): filled sections saved under a name and applied to another patient.
CREATE TABLE IF NOT EXISTS "case_template" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "name" text NOT NULL,
  "sections" jsonb NOT NULL,
  "owner_id" uuid,
  "use_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid,
  "retired_at" timestamp with time zone
);
