-- Money (PR C, Dec 2026): dated price list, packages, discount approval PIN, day close-out.
CREATE TABLE IF NOT EXISTS "charge_rate_change" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "rate_paise" integer,
  "active" boolean DEFAULT true NOT NULL,
  "from_date" text NOT NULL,
  "set_by" uuid,
  "set_by_name" text,
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  "applied_at" timestamp with time zone,
  "dropped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "charge_rate_change_code_idx" ON "charge_rate_change" ("code", "from_date");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bill_package" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "name" text NOT NULL,
  "items" jsonb NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bill" ADD COLUMN IF NOT EXISTS "package_id" uuid;
--> statement-breakpoint
ALTER TABLE "bill" ADD COLUMN IF NOT EXISTS "discount_approved_by" uuid;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "approve_pin_hash" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "day_close" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "close_date" text NOT NULL,
  "expected" jsonb NOT NULL,
  "counted" jsonb NOT NULL,
  "difference_paise" integer NOT NULL,
  "note" text,
  "by_id" uuid NOT NULL,
  "by_name" text NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "day_close_date_idx" ON "day_close" ("branch_id", "close_date");
