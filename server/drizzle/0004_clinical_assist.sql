-- M3: eye clinical assist. The doctor's answers to suggestions and checks, and header items cleared with a note.
CREATE TABLE IF NOT EXISTS "assist_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL REFERENCES "visit"("id"),
	"patient_id" uuid NOT NULL REFERENCES "patient"("id"),
	"rule_key" text NOT NULL,
	"rule_code" text NOT NULL,
	"decision" text NOT NULL,
	"note" text,
	"decided_by" uuid NOT NULL,
	"decided_by_name" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assist_decision_visit_idx" ON "assist_decision" ("visit_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assist_decision_rule_idx" ON "assist_decision" ("rule_code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "header_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL REFERENCES "patient"("id"),
	"item_key" text NOT NULL,
	"note" text NOT NULL,
	"cleared_by" uuid NOT NULL,
	"cleared_by_name" text NOT NULL,
	"cleared_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "header_note_patient_idx" ON "header_note" ("patient_id");
