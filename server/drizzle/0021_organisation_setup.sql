-- Organisation setup (Z1, 17 Dec 2026): organisation and branch details, branch admins, people without a login,
-- departments, doctor and staff details, branch hours and doctor sittings (weekly, 2nd/4th Saturday, fixed dates).
ALTER TABLE "organisation" ADD COLUMN IF NOT EXISTS "details" jsonb;--> statement-breakpoint
ALTER TABLE "branch" ADD COLUMN IF NOT EXISTS "code" text;--> statement-breakpoint
ALTER TABLE "branch" ADD COLUMN IF NOT EXISTS "details" jsonb;--> statement-breakpoint
ALTER TABLE "branch" ADD COLUMN IF NOT EXISTS "own_timings" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branch" ADD COLUMN IF NOT EXISTS "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "branch" SET "code" = 'MAIN' WHERE "code" IS NULL AND "id" = (SELECT "id" FROM "branch" ORDER BY "created_at" LIMIT 1);--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "login_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "all_branches" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- the first admin (made at first-run setup) is the owner and sees every branch
UPDATE "app_user" SET "all_branches" = true WHERE "id" = (SELECT "id" FROM "app_user" ORDER BY "created_at" LIMIT 1);--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN IF NOT EXISTS "branch_id" uuid;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "department" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "specialty" text DEFAULT 'CORE' NOT NULL,
  "branch_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "department_code_idx" ON "department" ("organisation_id", "code");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "doctor_profile" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "app_user"("id") ON DELETE CASCADE,
  "organisation_id" uuid NOT NULL,
  "title" text,
  "qualification" text,
  "registration_no" text,
  "council" text,
  "specialty" text DEFAULT 'CORE' NOT NULL,
  "department_id" uuid,
  "kind" text DEFAULT 'DRK-01' NOT NULL,
  "branch_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "phone" text,
  "email" text,
  "fee_paise" integer,
  "follow_up_fee_paise" integer,
  "slot_minutes" integer,
  "max_per_day" integer,
  "signature_line" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_profile" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "app_user"("id") ON DELETE CASCADE,
  "organisation_id" uuid NOT NULL,
  "designation" text NOT NULL,
  "department_id" uuid,
  "phone" text,
  "email" text,
  "joined_on" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sitting" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL,
  "branch_id" uuid,
  "doctor_id" uuid REFERENCES "app_user"("id") ON DELETE CASCADE,
  "pattern" text NOT NULL,
  "weekdays" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "weeks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "month_days" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "dates" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "from_time" text NOT NULL,
  "to_time" text NOT NULL,
  "session" text,
  "slot_minutes" integer,
  "max_patients" integer,
  "valid_from" text,
  "valid_to" text,
  "note" text,
  "row_no" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sitting_doctor_idx" ON "sitting" ("doctor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sitting_branch_idx" ON "sitting" ("branch_id");
