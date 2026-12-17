-- New patient (R2, Dec 2026): country of each phone number (CORE "Country codes" CCD-xx; null = the clinic's
-- default country, Settings > Rules RUL-003) and payer details (CORE "Payer details" field keys -> values).
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "mobile_cc" text;--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "alt_mobile_cc" text;--> statement-breakpoint
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "payer_details" jsonb;
