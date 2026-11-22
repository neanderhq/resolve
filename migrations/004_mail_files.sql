ALTER TABLE mail_outbox DROP CONSTRAINT mail_outbox_state_check;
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
