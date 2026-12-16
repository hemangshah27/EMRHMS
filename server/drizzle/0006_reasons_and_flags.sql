-- M3: reasons for visit (several, one shared value with who set it) and attention flags with follow-up remarks.
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "reasons" text;
--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "reason_by" uuid;
--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "reason_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "visit" SET "reasons" = "reason" WHERE "reasons" IS NULL AND "reason" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_flag" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL REFERENCES "patient"("id"),
	"visit_id" uuid REFERENCES "visit"("id"),
	"flag_code" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"due_date" text,
	"raised_by" uuid NOT NULL,
	"raised_by_name" text NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_by" uuid,
	"resolved_by_name" text,
	"resolved_at" timestamp with time zone,
	"resolution" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_flag_patient_idx" ON "patient_flag" ("patient_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_flag_status_idx" ON "patient_flag" ("status","flag_code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_flag_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flag_id" uuid NOT NULL REFERENCES "patient_flag"("id"),
	"outcome" text,
	"note" text,
	"by_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
