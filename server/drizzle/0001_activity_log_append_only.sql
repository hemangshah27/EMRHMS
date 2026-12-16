-- Activity log: append-only and hash-chained.
--
-- * seq, at, prev_hash and hash are always set here, never by the application.
-- * A transaction-level advisory lock serialises writers, so seq order is chain order.
-- * UPDATE, DELETE and TRUNCATE are refused for every database user that is not a superuser
--   able to drop these triggers; the installer's runtime role also gets no UPDATE/DELETE grant.

CREATE SEQUENCE IF NOT EXISTS activity_log_seq;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION activity_log_row_hash(prev text, r activity_log) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(
    prev || E'\n' ||
    r.seq::text || '|' ||
    to_char(r.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
    coalesce(r.organisation_id::text, '') || '|' ||
    coalesce(r.branch_id::text, '') || '|' ||
    coalesce(r.user_id::text, '') || '|' ||
    coalesce(r.username, '') || '|' ||
    coalesce(r.workstation, '') || '|' ||
    coalesce(r.ip, '') || '|' ||
    r.action || '|' ||
    r.entity || '|' ||
    coalesce(r.entity_id, '') || '|' ||
    coalesce(r.section, '') || '|' ||
    coalesce(r.before::text, '') || '|' ||
    coalesce(r.after::text, ''),
  'UTF8')), 'hex')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION activity_log_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('activity_log_chain'));
  SELECT hash INTO last_hash FROM activity_log ORDER BY seq DESC LIMIT 1;
  NEW.seq := nextval('activity_log_seq');
  NEW.at := clock_timestamp();
  NEW.prev_hash := coalesce(last_hash, repeat('0', 64));
  NEW.hash := activity_log_row_hash(NEW.prev_hash, NEW);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER activity_log_chain BEFORE INSERT ON activity_log
  FOR EACH ROW EXECUTE FUNCTION activity_log_before_insert();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION activity_log_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity_log is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER activity_log_no_update BEFORE UPDATE OR DELETE ON activity_log
  FOR EACH ROW EXECUTE FUNCTION activity_log_refuse_change();
--> statement-breakpoint
CREATE TRIGGER activity_log_no_truncate BEFORE TRUNCATE ON activity_log
  FOR EACH STATEMENT EXECUTE FUNCTION activity_log_refuse_change();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON activity_log FROM PUBLIC;
--> statement-breakpoint
-- The installer creates avc_app (runtime) next to avc_owner (migrations). Give the runtime
-- role only what it needs on the log when it exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'avc_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON activity_log FROM avc_app;
    GRANT SELECT, INSERT ON activity_log TO avc_app;
    GRANT USAGE ON SEQUENCE activity_log_seq TO avc_app;
  END IF;
END
$$;
