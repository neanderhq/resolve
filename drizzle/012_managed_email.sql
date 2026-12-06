-- Generated from migrations/012_managed_email.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='012_managed_email.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='012_managed_email.sql' AND checksum='a41dbf029c1f0fbafed4306114fc510637b46dbf3605b7ac431ab470daacdece') THEN RAISE EXCEPTION 'Applied migration changed: 012_managed_email.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE mail_outbox ADD COLUMN managed boolean NOT NULL DEFAULT false;
ALTER TABLE mail_reply_routes ADD COLUMN managed_alias text UNIQUE
  CHECK (managed_alias ~ '^[a-f0-9]{24}$');

CREATE TABLE managed_mail_jobs (
  id text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  outbox_id uuid UNIQUE REFERENCES mail_outbox(id),
  recovery_hash text UNIQUE REFERENCES recovery_tokens(token_hash) ON DELETE CASCADE,
  recipient text NOT NULL,
  request bytea,
  status text NOT NULL DEFAULT 'unconfirmed'
    CHECK (status IN ('unconfirmed','queued','accepted','uncertain','rejected','expired')),
  provider_message_id text,
  retry_at timestamptz,
  error_code text,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(outbox_id,recovery_hash)=1)
);
CREATE INDEX managed_mail_poll ON managed_mail_jobs(tenant_id,checked_at,created_at)
  WHERE status IN ('unconfirmed','queued','uncertain');
CREATE INDEX managed_unprepared_outbox ON mail_outbox(tenant_id,created_at)
  WHERE managed AND state='queued';

CREATE TABLE managed_mail_inbox_cursor (
  tenant_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  cursor text NOT NULL
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('012_managed_email.sql','a41dbf029c1f0fbafed4306114fc510637b46dbf3605b7ac431ab470daacdece');
 END IF;
END $resolve_bridge$;
