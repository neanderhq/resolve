-- Generated from migrations/018_open_email_intake.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='018_open_email_intake.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='018_open_email_intake.sql' AND checksum='fde8c91601976f7abb217bee71964fb5e9865a94e7edadddc3270e34dfaa3219') THEN RAISE EXCEPTION 'Applied migration changed: 018_open_email_intake.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$-- Email from anybody, spam, confirmations, staff email and the state of scheduled checks.
ALTER TABLE users ADD COLUMN muted_mail text[] NOT NULL DEFAULT '{}'
  CHECK (muted_mail <@ ARRAY['new','assigned','answered']);

ALTER TABLE tickets ADD COLUMN spam_at timestamptz;
ALTER TABLE tickets ADD COLUMN spam_by uuid;
ALTER TABLE tickets ADD CONSTRAINT tickets_spam_by FOREIGN KEY (tenant_id,spam_by) REFERENCES users(tenant_id,id);
-- Spam leaves every list the same way an archived ticket does.
ALTER TABLE tickets ADD CONSTRAINT tickets_spam_is_archived CHECK (spam_at IS NULL OR archived_at IS NOT NULL);

CREATE TABLE mail_blocked_senders (
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  email text NOT NULL,
  -- False when the marked email was not confirmed: then only unconfirmed email from this address is spam.
  verified boolean NOT NULL,
  blocked_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,email),
  FOREIGN KEY (tenant_id,blocked_by) REFERENCES users(tenant_id,id)
);

-- What staff should know about one message that came by email.
CREATE TABLE message_mail (
  message_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  verified boolean NOT NULL,
  separate boolean NOT NULL DEFAULT false,
  shortened boolean NOT NULL DEFAULT false,
  maybe_files boolean NOT NULL DEFAULT false,
  lost_files text[] NOT NULL DEFAULT '{}',
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,message_id) REFERENCES messages(tenant_id,id)
);
CREATE INDEX message_mail_ticket ON message_mail(tenant_id,ticket_id);

ALTER TABLE mail_intake DROP CONSTRAINT mail_intake_state_check;
ALTER TABLE mail_intake ADD CONSTRAINT mail_intake_state_check CHECK (state IN ('pending','reviewed','dismissed','spam','ticket'));
ALTER TABLE mail_intake ADD COLUMN verified boolean NOT NULL DEFAULT false;
ALTER TABLE mail_intake ADD COLUMN shortened boolean NOT NULL DEFAULT false;
ALTER TABLE mail_intake ADD COLUMN maybe_files boolean NOT NULL DEFAULT false;
ALTER TABLE mail_intake ADD COLUMN lost_files text[] NOT NULL DEFAULT '{}';
ALTER TABLE mail_intake ADD COLUMN ticket_id uuid;
ALTER TABLE mail_intake ADD CONSTRAINT mail_intake_ticket FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id);
UPDATE mail_intake SET verified=true WHERE reason='Unknown or inactive sender; identity not verified.';

ALTER TABLE mail_received ADD COLUMN fingerprint text;
ALTER TABLE mail_received ADD COLUMN received_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX mail_received_fingerprint ON mail_received(tenant_id,fingerprint) WHERE fingerprint IS NOT NULL;

-- Short emails the app writes itself: "we got your request" and news for staff.
CREATE TABLE mail_notices (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  kind text NOT NULL CHECK (kind IN ('received','new','assigned','answered','check')),
  recipient_id uuid NOT NULL,
  ticket_id uuid,
  tickets integer NOT NULL DEFAULT 1 CHECK (tickets > 0),
  -- The same news reaches the same person once.
  event_key text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','suppressed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,recipient_id,kind,event_key),
  FOREIGN KEY (tenant_id,recipient_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
CREATE INDEX mail_notices_waiting ON mail_notices(tenant_id,created_at) WHERE state='queued';
CREATE INDEX mail_notices_ticket ON mail_notices(tenant_id,ticket_id);

ALTER TABLE managed_mail_jobs ADD COLUMN notice_id uuid UNIQUE REFERENCES mail_notices(id);
ALTER TABLE managed_mail_jobs DROP CONSTRAINT managed_mail_jobs_check;
ALTER TABLE managed_mail_jobs ADD CONSTRAINT managed_mail_jobs_check CHECK (num_nonnulls(outbox_id,recovery_hash,notice_id)=1);

CREATE TABLE automation_status (
  tenant_id uuid PRIMARY KEY REFERENCES businesses(id),
  enabled_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('018_open_email_intake.sql','fde8c91601976f7abb217bee71964fb5e9865a94e7edadddc3270e34dfaa3219');
 END IF;
END $resolve_bridge$;
