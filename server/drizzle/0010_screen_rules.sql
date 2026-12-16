-- Screen rules (Dec 2026): mobile number checked by a WhatsApp confirmation; staff tick Verified.
-- The number that was checked is kept, so a changed number shows as not checked again.
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "mobile_verified_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "mobile_verified_by" uuid;
--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "mobile_verified_number" text;
