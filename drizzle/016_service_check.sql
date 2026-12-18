-- Generated from migrations/016_service_check.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='016_service_check.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='016_service_check.sql' AND checksum='b07900323108c19e4e459ea278e5db003557ea95b63e15deef200cf2d73188cb') THEN RAISE EXCEPTION 'Applied migration changed: 016_service_check.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$CREATE TABLE service_check_settings (
  tenant_id uuid PRIMARY KEY REFERENCES businesses(id),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  specialist_group_id uuid,
  revision uuid NOT NULL,
  FOREIGN KEY (tenant_id,specialist_group_id) REFERENCES groups(tenant_id,id)
);

CREATE TABLE ticket_service_checks (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('passed','failed')),
  handed_off boolean NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('016_service_check.sql','b07900323108c19e4e459ea278e5db003557ea95b63e15deef200cf2d73188cb');
 END IF;
END $resolve_bridge$;
