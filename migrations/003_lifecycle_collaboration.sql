ALTER TABLE tickets DROP CONSTRAINT tickets_status_check;
ALTER TABLE tickets ADD CONSTRAINT tickets_status_check CHECK (status IN ('new','open','pending_customer','resolved','closed'));
ALTER TABLE tickets ALTER COLUMN status SET DEFAULT 'new';
ALTER TABLE tickets ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE tickets ADD COLUMN resolution_details text NOT NULL DEFAULT '';
ALTER TABLE tickets ADD COLUMN resolved_at timestamptz;
ALTER TABLE tickets ADD COLUMN closed_at timestamptz;
ALTER TABLE tickets ADD COLUMN followup_of uuid;
ALTER TABLE tickets ADD FOREIGN KEY (tenant_id,followup_of) REFERENCES tickets(tenant_id,id);
UPDATE tickets SET resolved_at=updated_at WHERE status='resolved';

CREATE FUNCTION bump_ticket_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.version := OLD.version + 1; NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
CREATE TRIGGER ticket_version BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION bump_ticket_version();

CREATE TABLE ticket_drafts (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reply','note')),
  body text NOT NULL CHECK (length(body)<=20000),
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id,ticket_id,user_id,kind),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE ticket_submissions (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  fingerprint text NOT NULL,
  redirect text NOT NULL,
  PRIMARY KEY (tenant_id,user_id,submission_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE ticket_cc (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id,user_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
ALTER TABLE messages ADD CONSTRAINT messages_tenant_id_unique UNIQUE (tenant_id,id);
CREATE TABLE mail_outbox (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  message_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','failed','accepted','suppressed')),
  attempts integer NOT NULL DEFAULT 0,
  provider_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,message_id,recipient_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,message_id) REFERENCES messages(tenant_id,id),
  FOREIGN KEY (tenant_id,recipient_id) REFERENCES users(tenant_id,id)
);
