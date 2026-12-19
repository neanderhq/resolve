-- Generated from migrations/017_ticket_followups.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='017_ticket_followups.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='017_ticket_followups.sql' AND checksum='16f76d5390cf82947197230d1fbcb0f14251eb905dbc492fa4cd376f840d299c') THEN RAISE EXCEPTION 'Applied migration changed: 017_ticket_followups.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$CREATE TABLE ticket_followups (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  revision uuid NOT NULL,
  due_at timestamptz,
  utc_offset_minutes smallint NOT NULL CHECK (utc_offset_minutes BETWEEN -840 AND 840),
  remind_day_before boolean NOT NULL CHECK (NOT remind_day_before OR due_at IS NOT NULL),
  PRIMARY KEY (tenant_id,ticket_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('017_ticket_followups.sql','16f76d5390cf82947197230d1fbcb0f14251eb905dbc492fa4cd376f840d299c');
 END IF;
END $resolve_bridge$;
