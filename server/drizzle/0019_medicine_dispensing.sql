-- Medicines given at the desk (17 Dec 2026, RUL-105): what a pack holds and costs, the medicine bill, and
-- stock-out rows written when that bill is paid (the pharmacy module takes these over later).
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "pack_kind" text;--> statement-breakpoint
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "pack_size" double precision;--> statement-breakpoint
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "pack_name" text;--> statement-breakpoint
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "price_paise" integer;--> statement-breakpoint
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "sell_loose" boolean;--> statement-breakpoint
ALTER TABLE "medicine_info" ADD COLUMN IF NOT EXISTS "dose_amount" double precision;--> statement-breakpoint
ALTER TABLE "bill" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'SRV' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "medicine_dispense" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "visit_id" uuid REFERENCES "visit"("id"),
  "bill_id" uuid REFERENCES "bill"("id"),
  "entry_id" text,
  "med_code" text NOT NULL,
  "qty" double precision NOT NULL,
  "unit" text NOT NULL,
  "packs" double precision,
  "pieces" double precision,
  "amount_paise" integer NOT NULL,
  "status" text NOT NULL,
  "batch_id" uuid,
  "out_at" timestamp with time zone,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medicine_dispense_visit_idx" ON "medicine_dispense" ("visit_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medicine_dispense_med_idx" ON "medicine_dispense" ("med_code", "status");
