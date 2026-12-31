-- Generated from migrations/020_search_replies_files.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='020_search_replies_files.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='020_search_replies_files.sql' AND checksum='fb5228683388c35b1f2cfd08355c789843b08f901fbedfc4a17e17cb7abf4007') THEN RAISE EXCEPTION 'Applied migration changed: 020_search_replies_files.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$-- Search inside messages, replies the whole team shares, and larger files that travel with their message.
CREATE INDEX message_words ON messages USING gin (to_tsvector('simple',translate(body,'-_/@.,:;#+=&%~<>',repeat(' ',16))));

CREATE TABLE team_replies (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,updated_by) REFERENCES users(tenant_id,id)
);
CREATE UNIQUE INDEX team_reply_title ON team_replies(tenant_id,lower(title));

-- Pictures and PDFs are packed already, so the database does not try to shrink them again.
ALTER TABLE attachments DROP CONSTRAINT attachments_content_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_content_check CHECK (octet_length(content) BETWEEN 1 AND 10485760);
ALTER TABLE attachments ALTER COLUMN content SET STORAGE EXTERNAL;
ALTER TABLE attachments ADD COLUMN preview bytea CHECK (octet_length(preview) <= 1048576);
CREATE INDEX attachment_author ON attachments(tenant_id,author_id,created_at);

-- Files somebody added to a message that is not sent yet. Only they can use them, for one day.
CREATE TABLE pending_files (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  author_id uuid NOT NULL,
  filename text NOT NULL CHECK (length(filename) BETWEEN 5 AND 80),
  content_type text NOT NULL CHECK (content_type IN ('text/plain','application/pdf','image/jpeg','image/png')),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760),
  preview bytea CHECK (octet_length(preview) <= 1048576),
  checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id,author_id) REFERENCES users(tenant_id,id)
);
ALTER TABLE pending_files ALTER COLUMN content SET STORAGE EXTERNAL;
CREATE INDEX pending_file_author ON pending_files(tenant_id,author_id,created_at);
CREATE INDEX pending_file_age ON pending_files(created_at);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('020_search_replies_files.sql','fb5228683388c35b1f2cfd08355c789843b08f901fbedfc4a17e17cb7abf4007');
 END IF;
END $resolve_bridge$;
