-- Generated from migrations/019_team_and_company.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='019_team_and_company.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='019_team_and_company.sql' AND checksum='a00aaffad4d7b4b24c967a589dba17f3ae501f3e6a1a558d3e828733585f550d') THEN RAISE EXCEPTION 'Applied migration changed: 019_team_and_company.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$-- The company's logo, invitations that can be looked up by person, and one email for many new tickets.
CREATE TABLE business_logos (
  tenant_id uuid PRIMARY KEY REFERENCES businesses(id),
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 131072),
  -- Part of the public address, so it changes with every picture and cannot be guessed from the workspace.
  version text NOT NULL UNIQUE CHECK (version ~ '^[a-f0-9]{32}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recovery_tokens_user ON recovery_tokens(tenant_id,user_id);

-- Who a summary is about, when it is not about one ticket.
ALTER TABLE mail_notices ADD COLUMN about_id uuid;
ALTER TABLE mail_notices ADD CONSTRAINT mail_notices_about FOREIGN KEY (tenant_id,about_id) REFERENCES users(tenant_id,id);
CREATE INDEX mail_notices_about_person ON mail_notices(tenant_id,about_id,created_at) WHERE about_id IS NOT NULL;
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('019_team_and_company.sql','a00aaffad4d7b4b24c967a589dba17f3ae501f3e6a1a558d3e828733585f550d');
 END IF;
END $resolve_bridge$;
