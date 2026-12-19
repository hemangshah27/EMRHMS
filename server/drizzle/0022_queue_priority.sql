-- Queue side box (18 Dec 2026): priority marks with the reason (RUL-159) and "not present" (RUL-160),
-- which moves a patient down the list without losing their number.
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "priority" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "priority_note" text;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "priority_by" uuid;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "priority_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "not_present_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visit" ADD COLUMN IF NOT EXISTS "not_present_count" integer DEFAULT 0 NOT NULL;
