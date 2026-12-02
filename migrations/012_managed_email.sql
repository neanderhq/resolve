ALTER TABLE mail_outbox ADD COLUMN managed boolean NOT NULL DEFAULT false;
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
