-- Generated from migrations/013_sla_replay.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='013_sla_replay.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='013_sla_replay.sql' AND checksum='ea2a859b87cb021c8b5c2f69cd7f57d3954a241c03f8aa66cdc67ed02663c681') THEN RAISE EXCEPTION 'Applied migration changed: 013_sla_replay.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE ticket_sla ADD COLUMN replay_pending boolean NOT NULL DEFAULT false;
CREATE INDEX ticket_sla_pending ON ticket_sla(tenant_id,ticket_id) WHERE replay_pending;
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('013_sla_replay.sql','ea2a859b87cb021c8b5c2f69cd7f57d3954a241c03f8aa66cdc67ed02663c681');
 END IF;
END $resolve_bridge$;
