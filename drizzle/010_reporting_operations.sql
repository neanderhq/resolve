-- Generated from migrations/010_reporting_operations.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='010_reporting_operations.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='010_reporting_operations.sql' AND checksum='b3188cd1358ddba6d03dfc321a6507a0ee482eb4e9494dc993786a4374da4091') THEN RAISE EXCEPTION 'Applied migration changed: 010_reporting_operations.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE tickets ADD COLUMN archived_at timestamptz;
ALTER TABLE attachments ADD COLUMN archived_at timestamptz;
ALTER TABLE attachments ADD COLUMN archive_version integer NOT NULL DEFAULT 1;
CREATE INDEX tickets_active_queue ON tickets(tenant_id,status,updated_at DESC) WHERE archived_at IS NULL;
CREATE TABLE operation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  actor_id uuid NOT NULL,
  kind text NOT NULL,
  resource_id uuid,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX operation_events_business ON operation_events(tenant_id,id DESC);
CREATE FUNCTION preserve_operation_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Operation audit events are immutable';
END;
$$;
CREATE TRIGGER operation_event_immutable BEFORE UPDATE OR DELETE ON operation_events
FOR EACH ROW EXECUTE FUNCTION preserve_operation_event();
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('010_reporting_operations.sql','b3188cd1358ddba6d03dfc321a6507a0ee482eb4e9494dc993786a4374da4091');
 END IF;
END $resolve_bridge$;
