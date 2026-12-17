-- Medicines (17 Dec 2026): what each medicine is (form, contents) and its standard values per specialty, so
-- picking a medicine fills the line (RUL-096) and checks can go by contents (RUL-098, RUL-100 .. RUL-102).
CREATE TABLE IF NOT EXISTS "medicine_info" (
  "med_code" text PRIMARY KEY NOT NULL,
  "form" text,
  "contents" text[] DEFAULT '{}'::text[] NOT NULL,
  "contents_text" text,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "medicine_standard" (
  "med_code" text NOT NULL,
  "specialty" text DEFAULT '' NOT NULL,
  "dose" text,
  "often" text,
  "dur_num" text,
  "dur_code" text,
  "eye" text,
  "notes" text[] DEFAULT '{}'::text[] NOT NULL,
  "updated_by" uuid,
  "updated_by_name" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "medicine_standard_med_code_specialty_pk" PRIMARY KEY("med_code","specialty")
);
