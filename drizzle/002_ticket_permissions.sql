-- Generated from migrations/002_ticket_permissions.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='002_ticket_permissions.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='002_ticket_permissions.sql' AND checksum='5efdd22f5b30ee4e5e8526fe98ecba5b40110d920f4d4de6a88d476d1dcf4265') THEN RAISE EXCEPTION 'Applied migration changed: 002_ticket_permissions.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','manager','agent','customer'));

CREATE TABLE ticket_user_grants (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,ticket_id,user_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,granted_by) REFERENCES users(tenant_id,id)
);
CREATE TABLE ticket_organization_grants (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,ticket_id,organization_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,organization_id) REFERENCES organizations(tenant_id,id),
  FOREIGN KEY (tenant_id,granted_by) REFERENCES users(tenant_id,id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('002_ticket_permissions.sql','5efdd22f5b30ee4e5e8526fe98ecba5b40110d920f4d4de6a88d476d1dcf4265');
 END IF;
END $resolve_bridge$;
