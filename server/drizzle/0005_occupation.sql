-- M3: occupation (several allowed, comma-separated codes: OCC-xx, the clinic's own OCC-Lxx, OCV-xx for
-- what a driver drives), with who set it last, for campaign reports.
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "occupation" text;
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "occupation_by" uuid;
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "occupation_at" timestamp with time zone;
