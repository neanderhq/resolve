-- Generated from migrations/011_attachment_formats.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='011_attachment_formats.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='011_attachment_formats.sql' AND checksum='6cabaf69efa626ac24d5e844ba3fa21dbd4bf6997b1c014425cc02fd82b95056') THEN RAISE EXCEPTION 'Applied migration changed: 011_attachment_formats.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$-- Expand only the MIME allowlist; retain all bytes, size constraints and relations.
ALTER TABLE attachments DROP CONSTRAINT attachments_content_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_content_type_check
  CHECK (content_type IN ('text/plain','application/pdf','image/jpeg','image/png'));
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('011_attachment_formats.sql','6cabaf69efa626ac24d5e844ba3fa21dbd4bf6997b1c014425cc02fd82b95056');
 END IF;
END $resolve_bridge$;
