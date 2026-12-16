CREATE TABLE IF NOT EXISTS "print_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL REFERENCES "visit"("id"),
	"what" text NOT NULL,
	"lang" text DEFAULT 'en' NOT NULL,
	"data" jsonb,
	"by_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "print_log_visit_idx" ON "print_log" USING btree ("visit_id","what");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "visit_charge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL REFERENCES "visit"("id"),
	"patient_id" uuid NOT NULL REFERENCES "patient"("id"),
	"service_code" text NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"note" text,
	"added_by" uuid NOT NULL,
	"added_by_name" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bill_id" uuid
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_charge_visit_idx" ON "visit_charge" USING btree ("visit_id");
