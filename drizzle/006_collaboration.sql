-- Generated from migrations/006_collaboration.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='006_collaboration.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='006_collaboration.sql' AND checksum='ded0ebb724643ab723ae61b5a24e101d4dc991b29560f11bc0f007538992f58b') THEN RAISE EXCEPTION 'Applied migration changed: 006_collaboration.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE tickets ADD COLUMN merged_into uuid;
ALTER TABLE tickets ADD COLUMN merged_at timestamptz;
ALTER TABLE tickets ADD COLUMN merged_by uuid;
ALTER TABLE tickets ADD FOREIGN KEY (tenant_id,merged_into) REFERENCES tickets(tenant_id,id);
ALTER TABLE tickets ADD FOREIGN KEY (tenant_id,merged_by) REFERENCES users(tenant_id,id);
ALTER TABLE tickets ADD CHECK (merged_into IS NULL OR merged_into<>id);
CREATE INDEX tickets_merge_parent ON tickets(tenant_id,merged_into) WHERE merged_into IS NOT NULL;

CREATE TABLE canned_replies (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id),
  UNIQUE (tenant_id,user_id,title)
);
CREATE TABLE staff_notifications (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  message_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  UNIQUE (tenant_id,message_id,recipient_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,message_id) REFERENCES messages(tenant_id,id),
  FOREIGN KEY (tenant_id,recipient_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX staff_notifications_inbox ON staff_notifications(tenant_id,recipient_id,created_at DESC);
CREATE TABLE ticket_presence (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id,user_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
ALTER TABLE ticket_drafts ADD COLUMN base_version integer;
ALTER TABLE ticket_drafts ADD COLUMN mentions uuid[] NOT NULL DEFAULT '{}';
UPDATE ticket_drafts d SET base_version=t.version FROM tickets t WHERE t.tenant_id=d.tenant_id AND t.id=d.ticket_id;
ALTER TABLE ticket_drafts ALTER COLUMN base_version SET NOT NULL;
ALTER TABLE ticket_drafts ADD CHECK (base_version>0 AND cardinality(mentions)<=20);
CREATE TABLE draft_saves (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  save_id uuid NOT NULL,
  fingerprint text NOT NULL,
  PRIMARY KEY (tenant_id,user_id,save_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('006_collaboration.sql','ded0ebb724643ab723ae61b5a24e101d4dc991b29560f11bc0f007538992f58b');
 END IF;
END $resolve_bridge$;
