-- Generated from migrations/015_composer_browser_binding.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='015_composer_browser_binding.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='015_composer_browser_binding.sql' AND checksum='2521ec6d74ef55d7530d228f81de30f1312484c985fc2e51332f64b3d7b589e0') THEN RAISE EXCEPTION 'Applied migration changed: 015_composer_browser_binding.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE sessions ADD COLUMN composer_browser_token text;
ALTER TABLE composer_logouts DROP COLUMN generation;
ALTER TABLE composer_logouts ADD COLUMN generation integer NOT NULL DEFAULT 1;
ALTER TABLE composer_logouts ALTER COLUMN generation SET DEFAULT 0;
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('015_composer_browser_binding.sql','2521ec6d74ef55d7530d228f81de30f1312484c985fc2e51332f64b3d7b589e0');
 END IF;
END $resolve_bridge$;
