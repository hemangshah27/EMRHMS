CREATE TABLE "activity_log" (
	"seq" bigint PRIMARY KEY DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"organisation_id" uuid,
	"branch_id" uuid,
	"user_id" uuid,
	"username" text,
	"workstation" text,
	"ip" text,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"section" text,
	"before" jsonb,
	"after" jsonb,
	"prev_hash" text DEFAULT '' NOT NULL,
	"hash" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "app_user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "backup_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"file_name" text,
	"bytes" bigint,
	"sha256" text,
	"manifest" jsonb,
	"copies" text[] DEFAULT '{}'::text[] NOT NULL,
	"error" text,
	"verified_at" timestamp with time zone,
	"verify_ok" boolean,
	"verify_note" text,
	"started_by" uuid
);
--> statement-breakpoint
CREATE TABLE "branch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_code_map" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "master_code_map_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"old_code" text NOT NULL,
	"old_file" text,
	"old_sheet" text,
	"module" text NOT NULL,
	"new_file" text NOT NULL,
	"new_sheet" text NOT NULL,
	"new_code" text NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "master_field" (
	"field_code" text PRIMARY KEY NOT NULL,
	"section_code" text NOT NULL,
	"section" text NOT NULL,
	"field" text NOT NULL,
	"how_recorded" text,
	"eye" text,
	"owner_module" text NOT NULL,
	"notes" text,
	"modules" text[] NOT NULL,
	"in_current_pack" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_item" (
	"module" text NOT NULL,
	"sheet" text NOT NULL,
	"row_no" integer NOT NULL,
	"code" text,
	"data" jsonb NOT NULL,
	CONSTRAINT "master_item_module_sheet_row_no_pk" PRIMARY KEY("module","sheet","row_no")
);
--> statement-breakpoint
CREATE TABLE "master_module" (
	"code" text PRIMARY KEY NOT NULL,
	"layer" text NOT NULL,
	"name" text NOT NULL,
	"phase" text NOT NULL,
	"file" text,
	"depends_on" text,
	"covers" text,
	"prefixes" text[] DEFAULT '{}'::text[] NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_option" (
	"option_code" text PRIMARY KEY NOT NULL,
	"field_code" text NOT NULL,
	"label_en" text NOT NULL,
	"label_hi" text,
	"label_gu" text,
	"source" text,
	"sub_area" text,
	"status" text NOT NULL,
	"module" text NOT NULL,
	"field_owner" text NOT NULL,
	"local" boolean DEFAULT false NOT NULL,
	"in_current_pack" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_pack" (
	"version" text PRIMARY KEY NOT NULL,
	"source_hash" text NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"loaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"loaded_by" uuid,
	"gate_passed" boolean NOT NULL,
	"gate" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"counts" jsonb NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_prefix" (
	"prefix" text NOT NULL,
	"module" text NOT NULL,
	"sheet" text NOT NULL,
	"items" integer NOT NULL,
	CONSTRAINT "master_prefix_prefix_module_sheet_pk" PRIMARY KEY("prefix","module","sheet")
);
--> statement-breakpoint
CREATE TABLE "master_sheet" (
	"module" text NOT NULL,
	"sheet" text NOT NULL,
	"headers" text[] NOT NULL,
	"code_column" text,
	"rows" integer NOT NULL,
	CONSTRAINT "master_sheet_module_sheet_pk" PRIMARY KEY("module","sheet")
);
--> statement-breakpoint
CREATE TABLE "organisation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"workstation" text,
	"ip" text
);
--> statement-breakpoint
CREATE TABLE "user_grant" (
	"user_id" uuid NOT NULL,
	"section" text NOT NULL,
	"can_view" boolean DEFAULT false NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_grant_user_id_section_pk" PRIMARY KEY("user_id","section")
);
--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_organisation_id_organisation_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch" ADD CONSTRAINT "branch_organisation_id_organisation_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_grant" ADD CONSTRAINT "user_grant_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_log_entity_idx" ON "activity_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "activity_log_user_idx" ON "activity_log" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "master_code_map_old_idx" ON "master_code_map" USING btree ("old_code");--> statement-breakpoint
CREATE INDEX "master_code_map_new_idx" ON "master_code_map" USING btree ("new_code");--> statement-breakpoint
CREATE INDEX "master_field_section_idx" ON "master_field" USING btree ("section_code");--> statement-breakpoint
CREATE INDEX "master_item_code_idx" ON "master_item" USING btree ("code");--> statement-breakpoint
CREATE INDEX "master_option_field_idx" ON "master_option" USING btree ("field_code");--> statement-breakpoint
CREATE INDEX "master_option_module_idx" ON "master_option" USING btree ("module");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");