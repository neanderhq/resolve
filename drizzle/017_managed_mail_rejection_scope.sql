-- Generated from migrations/017_managed_mail_rejection_scope.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='017_managed_mail_rejection_scope.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='017_managed_mail_rejection_scope.sql' AND checksum='8fdc1217e23204477433f00b64fbccbbf169a28eb1d193fcff4558b7a955a24d') THEN RAISE EXCEPTION 'Applied migration changed: 017_managed_mail_rejection_scope.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE mail_received ALTER COLUMN tenant_id DROP NOT NULL;

ALTER TABLE mail_received ADD CONSTRAINT mail_received_inbox_rejections_only
  CHECK (tenant_id IS NOT NULL OR (provider_id LIKE 'ses:%' AND outcome = 'rejected-address'));
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('017_managed_mail_rejection_scope.sql','8fdc1217e23204477433f00b64fbccbbf169a28eb1d193fcff4558b7a955a24d');
 END IF;
END $resolve_bridge$;
