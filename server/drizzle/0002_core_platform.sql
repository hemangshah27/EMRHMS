CREATE TABLE "appointment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid,
	"name" text,
	"mobile" text,
	"doctor_id" uuid,
	"start_at" timestamp with time zone NOT NULL,
	"minutes" integer DEFAULT 10 NOT NULL,
	"reason" text,
	"note" text,
	"status" text DEFAULT 'APS-01' NOT NULL,
	"visit_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "bill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"bill_no" text NOT NULL,
	"patient_id" uuid NOT NULL,
	"visit_id" uuid,
	"bill_date" text NOT NULL,
	"payer_type" text,
	"subtotal_paise" integer NOT NULL,
	"discount_type" text,
	"discount_value" text,
	"discount_paise" integer DEFAULT 0 NOT NULL,
	"discount_reason" text,
	"total_paise" integer NOT NULL,
	"paid_paise" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	CONSTRAINT "bill_bill_no_unique" UNIQUE("bill_no")
);
--> statement-breakpoint
CREATE TABLE "bill_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"rate_paise" integer NOT NULL,
	"amount_paise" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "charge_rate" (
	"code" text PRIMARY KEY NOT NULL,
	"rate_paise" integer,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "number_sequence" (
	"organisation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "number_sequence_organisation_id_kind_year_pk" PRIMARY KEY("organisation_id","kind","year")
);
--> statement-breakpoint
CREATE TABLE "observation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"section" text NOT NULL,
	"field_code" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"eye" text,
	"value_code" text,
	"value_num" text,
	"value_text" text,
	"unit" text,
	"performed_by" uuid NOT NULL,
	"performed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid
);
--> statement-breakpoint
CREATE TABLE "patient" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_no" text NOT NULL,
	"old_id" text,
	"name" text NOT NULL,
	"name_local" text,
	"sex" text NOT NULL,
	"dob" text,
	"dob_estimated" boolean DEFAULT false NOT NULL,
	"mobile" text,
	"alt_mobile" text,
	"address" text,
	"city" text,
	"blood_group" text,
	"referral_type" text,
	"referred_by" text,
	"payer_type" text,
	"allergies" text,
	"consent_form" text,
	"consent_at" timestamp with time zone,
	"consent_by" uuid,
	"print_language" text DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "patient_patient_no_unique" UNIQUE("patient_no")
);
--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"receipt_no" text NOT NULL,
	"method" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"reference" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_by" uuid,
	CONSTRAINT "payment_receipt_no_unique" UNIQUE("receipt_no")
);
--> statement-breakpoint
CREATE TABLE "visit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"visit_date" text NOT NULL,
	"queue_no" integer NOT NULL,
	"reason" text,
	"mode" text DEFAULT 'VIS-10-001' NOT NULL,
	"status" text DEFAULT 'VIS-11-002' NOT NULL,
	"doctor_id" uuid,
	"appointment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"called_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancel_reason" text
);
--> statement-breakpoint
CREATE TABLE "visit_section" (
	"visit_id" uuid NOT NULL,
	"section" text NOT NULL,
	"performed_by" uuid NOT NULL,
	"performed_by_name" text NOT NULL,
	"performed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "visit_section_visit_id_section_pk" PRIMARY KEY("visit_id","section")
);
--> statement-breakpoint
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_doctor_id_app_user_id_fk" FOREIGN KEY ("doctor_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill" ADD CONSTRAINT "bill_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill" ADD CONSTRAINT "bill_visit_id_visit_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_item" ADD CONSTRAINT "bill_item_bill_id_bill_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bill"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_sequence" ADD CONSTRAINT "number_sequence_organisation_id_organisation_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_visit_id_visit_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient" ADD CONSTRAINT "patient_organisation_id_organisation_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient" ADD CONSTRAINT "patient_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_bill_id_bill_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bill"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit" ADD CONSTRAINT "visit_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit" ADD CONSTRAINT "visit_doctor_id_app_user_id_fk" FOREIGN KEY ("doctor_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_section" ADD CONSTRAINT "visit_section_visit_id_visit_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appointment_start_idx" ON "appointment" USING btree ("start_at");--> statement-breakpoint
CREATE INDEX "bill_patient_idx" ON "bill" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "bill_date_idx" ON "bill" USING btree ("branch_id","bill_date");--> statement-breakpoint
CREATE INDEX "observation_visit_idx" ON "observation" USING btree ("visit_id","section");--> statement-breakpoint
CREATE INDEX "observation_patient_field_idx" ON "observation" USING btree ("patient_id","field_code");--> statement-breakpoint
CREATE INDEX "patient_name_idx" ON "patient" USING btree ("name");--> statement-breakpoint
CREATE INDEX "patient_mobile_idx" ON "patient" USING btree ("mobile");--> statement-breakpoint
CREATE INDEX "patient_old_idx" ON "patient" USING btree ("old_id");--> statement-breakpoint
CREATE INDEX "payment_bill_idx" ON "payment" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "visit_date_idx" ON "visit" USING btree ("branch_id","visit_date");--> statement-breakpoint
CREATE INDEX "visit_patient_idx" ON "visit" USING btree ("patient_id");