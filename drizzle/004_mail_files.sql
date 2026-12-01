-- Generated from migrations/004_mail_files.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='004_mail_files.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='004_mail_files.sql' AND checksum='d2ff699d281d294a62c34d2a62d0ec1098b41616f15f21e7d16cad257d680075') THEN RAISE EXCEPTION 'Applied migration changed: 004_mail_files.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE mail_outbox DROP CONSTRAINT mail_outbox_state_check;
ALTER TABLE mail_outbox ADD CONSTRAINT mail_outbox_state_check CHECK (state IN ('queued','failed','accepted','suppressed','delivered','bounced','complained'));
ALTER TABLE mail_outbox ADD COLUMN lease_until timestamptz;
ALTER TABLE mail_outbox ADD COLUMN lease_token uuid;
ALTER TABLE mail_outbox ADD COLUMN first_attempt_at timestamptz;
ALTER TABLE mail_outbox ADD COLUMN payload jsonb;
CREATE UNIQUE INDEX mail_provider_id ON mail_outbox(provider_id) WHERE provider_id IS NOT NULL;
CREATE TABLE mail_reply_routes (
  token text PRIMARY KEY CHECK (token ~ '^[a-f0-9]{48}$'),
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  UNIQUE (tenant_id,ticket_id,recipient_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,recipient_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE mail_events (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  fingerprint text NOT NULL,
  type text NOT NULL,
  provider_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mail_event_provider ON mail_events(provider_id,type);
CREATE TABLE mail_intake (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  provider_id text NOT NULL UNIQUE,
  sender text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','reviewed','dismissed')),
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,reviewed_by) REFERENCES users(tenant_id,id)
);
CREATE TABLE mail_received (
  provider_id text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  outcome text NOT NULL
);
CREATE TABLE attachments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  message_id uuid NOT NULL,
  author_id uuid NOT NULL,
  filename text NOT NULL CHECK (length(filename) BETWEEN 5 AND 80),
  content_type text NOT NULL CHECK (content_type='text/plain'),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 262144),
  checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,message_id) REFERENCES messages(tenant_id,id),
  FOREIGN KEY (tenant_id,author_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX attachment_message ON attachments(tenant_id,ticket_id,message_id);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('004_mail_files.sql','d2ff699d281d294a62c34d2a62d0ec1098b41616f15f21e7d16cad257d680075');
 END IF;
END $resolve_bridge$;
