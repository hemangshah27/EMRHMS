CREATE INDEX IF NOT EXISTS "observation_field_value_idx" ON "observation" USING btree ("field_code","value_code");
