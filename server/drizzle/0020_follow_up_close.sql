-- Close the visit with a follow-up (Dec 2026, user request): next visit date, time and note on the visit
-- (the government rule to always give a follow-up date), the patient's email for the visit PDF, and a log of
-- what was sent to the patient (WhatsApp / email, which sections).
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_date" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_time" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_code" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_note" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_by" uuid;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_appointment_id" uuid;--> statement-breakpoint
-- day = exact date; week / month = a rough follow-up ("after 15 days", "after 1 month") shown on that week or month
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_precision" text;--> statement-breakpoint
-- a pattern such as 2nd Saturday: "2:6" (week 1-4 or -1 for the last, weekday 0 = Sunday)
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_pattern" text;--> statement-breakpoint
-- after-surgery schedule (CORE "Follow-up schedules", FUS code) and its later steps [{code, label, date, precision, optional}]
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_schedule" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "follow_up_plan" jsonb;--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "email" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "visit_send" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "visit_id" uuid NOT NULL REFERENCES "visit"("id"),
  "channel" text NOT NULL,
  "sent_to" text,
  "sections" text,
  "how" text NOT NULL,
  "error" text,
  "sent_by" uuid,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_send_visit_idx" ON "visit_send" ("visit_id");
